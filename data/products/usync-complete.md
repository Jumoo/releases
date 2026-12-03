# uSync.Complete: hand-written user information (EU CRA Annex II)

Draft. Each statement cites what it was checked against in an HTML comment
(Jumoo/uSync.Complete, v17/main, 3 Dec 2026). Mark anything not checked
with {unchecked}. Section keys are fixed: purpose, risks, secure-use,
data-changes, updates, decommission, integrators.

## purpose

uSync.Complete adds to uSync (see its own page) the tools to move settings, content, media, users and members between copies of an Umbraco site from the backoffice:

<!-- package descriptions: uSync.Publisher.csproj:10, uSync.Exporter.csproj:10, uSync.Snapshots.csproj:10, uSync.TimeMachine.csproj:10, uSync.Files.csproj:9, uSync.PeopleEdition.csproj:10; Restore.Azure: RestoreAzureExtensions.cs:18-33 -->
- **Publisher** sends content and settings to and from other Umbraco servers.
- **Exporter** builds a zip of chosen items to import on another site.
- **Snapshots** takes point-in-time copies of a site's settings and content.
- **Time Machine** records changes to the site so they can be rolled back.
- **Files** adds partial views, scripts and stylesheets to what uSync handles.
- **People Edition** syncs backoffice users and members.
- **Restore.Azure** (optional) keeps restore points in Azure Blob storage.

**Security environment.** uSync.Complete runs inside the Umbraco site and uses Umbraco's backoffice sign-in.

<!-- uSync.Expansions.Core/Controllers/uSyncExpansionsControllerBase.cs:18; TreeAccessuSync: uSyncExporterControllerBase.cs:21, uSyncSnapshotsControllerBase.cs:22, uSyncTimeMachineControllerBase.cs:19; Publisher permissions: uSyncPublisher.cs:174-180, SyncPublisherPipelineProcessor.cs:71-78; no AllowAnonymous -->
- Every backoffice API endpoint needs a signed-in backoffice user. Exporter, Snapshots and Time Machine also need the Settings or uSync section. Publishing needs the Push, Pull or Browse user permission.
<!-- uSyncPublisherOptions.cs:18; HMACAuthenticationAttribute.cs:27, 173-180, 222-228, 443-450 -->
- Publisher servers talk to each other through endpoints that only accept requests signed with a shared key (HMAC-SHA256, checked in constant time). A request must carry a timestamp within 5 minutes and a nonce that has not been seen before. Receiving pushes is off until you turn on `IncomingEnabled`.
<!-- IncomingKeyResolver.cs:133-134, 136-189; uSyncPublisherOptions.cs:79 -->
- `TrustedServers` lists the keys each sending server may use. Once set, only those keys are accepted.
<!-- PublishAuthGen.cs:17-25 -->
- Keys generated in the backoffice are 256-bit random values.
<!-- uSyncAuditLog: Queue/Persistence/Models/SyncLogEntryDto.cs:9-52; TimeMachineEvent.cs:42,46 -->
- Each publish, export and import is recorded in the `uSyncAuditLog` table with the user who ran it. Time Machine records the user behind each change.

<!-- LicenceExtensions.cs:28-29, 54-70; ConfigLicenceCheckerBase.cs:170,211; SubscriptionLicenceChecker.cs:127-148 -->
**Network connections.** Publisher connects only to the servers you configure. The licence check calls `check.jumoo.co.uk`. If that server cannot be reached, a licence that has been checked before keeps working.

## risks

<!-- uSync.PeopleEdition/Serializers/UserSerializer.cs:133-134; MemberSerializer.cs:193-194; uSyncExpansionBuilderExpensions.cs:199-207 -->
- **Password hashes in files.** With People Edition on, user and member files hold each account's password hash and settings, email address and lock-out state. People Edition is off unless you turn on `uSync:People:EnabledDefault` or a handler set that includes it. Treat these files, exports and snapshots as secrets.
<!-- ExporterPackStore.cs:19-22,55-87; SyncExporterService.cs:116-157 -->
- **Export packs hold site data.** An export zip can hold content, media and site files. Anyone who gets the zip gets that data, and anyone who can import one can change the site.
- **Imports, publishes and rollbacks overwrite the target site.** Restore points are taken before changes by default, but take a database backup before large changes. {unchecked}
<!-- UrlExtensions.cs:23-27 -->
- **Publisher does not insist on HTTPS.** A server address can be plain `http://`. Content, settings and, with People Edition, password hashes then cross the network unencrypted.
<!-- uSyncPublisherOptions.cs:61; HMACAuthenticationAttribute.cs:187-194 -->
- **Older signatures still accepted.** Until you set `RequireSignedRequests` to `true`, Publisher also accepts an older signature format that does not cover the request body.
<!-- SyncPublishConfigService.cs:273-277; PublisherKeyController.cs:85-104 -->
- **A leaked key lets another server push to yours.** Publisher keys sit in the site's configuration. Rotate them if they leak.
<!-- uSyncTimeMachineOptions.cs:15, 24; TimeMachineEntry.cs:13-15 -->
- **Time Machine keeps old versions.** When turned on, it keeps a before and after copy of each change for 30 days by default, including content that was later deleted.

## secure-use

- Use `https://` addresses for every Publisher server.
- Set `uSync:Publisher:Settings:RequireSignedRequests` to `true` once every server runs a version that signs request bodies.
- Turn on `IncomingEnabled` only on servers that should receive pushes, and list the allowed senders in `TrustedServers`.
- Keep Publisher keys out of source control: set them through environment variables or a secrets store. {unchecked}
- Grant the Push and Pull permissions only to the user groups that should publish between sites.
- Turn on People Edition only if you need to sync users or members, and keep its files out of public repositories.
<!-- uSyncPublisherOptions.cs:344; UrlExtensions.cs:30-45 -->
- Use `uSync:Publisher:Settings:Checking:ValidDomains` to limit which servers can be targets.

## data-changes

Turning on People Edition puts password hashes and personal data in the uSync files, export packs and snapshots. Turning on Time Machine keeps copies of changed and deleted content in the database. Turning on `IncomingEnabled`, adding trusted servers, or changing server addresses widens who can change the site and where its data goes. Changing the working folder (`uSync:WorkingFolder:Path`) moves temporary export and restore files, so keep it outside the web root.

## updates

uSync.Complete depends on uSync. Update both together to the latest release for your Umbraco major.

## decommission

<!-- tables: uSyncOptionsCreateOptionsMigration.cs:15-16; QueueCreateTableMigration.cs:15-30; RestorePointMigration.cs:17-18; MigrationCreateConfigTables.cs:16-17; ApprovalMigrationPlan.cs:31-32; BatchPushMigrationPlan.cs:27-28; CreateSnapshotTable.cs:18-19; CreateTimeMachineTables.cs:17-21 -->
<!-- files: SnapshotService.cs:59-61; RestorePointOptions.cs:8-9; ConfigLicenceCheckerBase.cs:39-40; IHostingEnvironmentExtensions.cs:55-62 -->
1. Remove the `uSync.Complete` package (and `uSync.Complete.Restore.Azure` if used), then uSync itself if you no longer need it (see its page). Redeploy.
2. Delete the `uSync/Snapshots` and `uSync/Restore` folders from the site, and the `uSync` folder under the local temp path or `uSync:WorkingFolder:Path` (exports, packs, restore working files).
3. If you used Restore.Azure, delete the restore container's contents in Azure Blob storage.
4. Delete the licence file `umbraco/Licenses/uSync.license` and the `uSync:Complete`, `uSync:Publisher`, `uSync:Snapshots`, `uSync:TimeMachine`, `uSync:Restore` and `uSync:People` configuration sections, including Publisher keys. Rotate those keys on any server that still trusts them.
5. Drop the database tables `uSyncOptions`, `uSyncQueue`, `uSyncAuditLog`, `uSyncRestore`, `uSyncPublisherServerConfig`, `uSyncPublisherApproval`, `uSyncPublisherBatchPush`, `uSyncSnapshotLog`, `uSyncTimeMachineEvents` and `uSyncTimeMachineEntries`. The audit log and Time Machine tables hold user names. Take a backup first.
6. Remove the uSync.Complete rows from Umbraco's key-value table (migration states and the trial key `usx_uSyncComplete_9.0`), and the `uSync.UserPermission.*` permissions from user groups. {unchecked}

## integrators

Publisher and Exporter build on uSync's handlers and serializers, so an extension written for uSync is published and exported too. See uSync's page for its extension points. {unchecked}
