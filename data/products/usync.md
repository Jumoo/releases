# uSync: hand-written user information (EU CRA Annex II)

Draft. Each statement cites what it was checked against in an HTML comment
(Jumoo/uSync, v17/main, 3 Dec 2026). Mark anything not checked with
{unchecked}. Section keys are fixed: purpose, risks, secure-use,
data-changes, updates, decommission, integrators.

## purpose

uSync writes the settings and content of an Umbraco site to files on disk, and reads them back into another copy of the site. Developers use it to keep development, staging and live sites in step through source control and deployment.

<!-- serializers: uSync.Core/Serialization/Serializers/ (directory listing) -->
- **What it handles:** content types, data types, media types, member types, templates, languages, dictionary items, domains, relation types, webhooks, content, blueprints and media. It does not handle backoffice users or members.
<!-- default folder: uSync.BackOffice/Configuration/uSyncSettings.cs:15-16; content root: uSync.BackOffice/Services/SyncFileService.cs:46-50 -->
- **Where the files go:** the `uSync/v17/` folder (one per major) under the site's content root, not its web root, so the web server does not serve them.
<!-- uSync.Backoffice.Management.Api/Controllers/uSyncControllerBase.cs:16; uSync.BackOffice/uSyncBackOfficeBuilderExtensions.cs:274-282; grep for AllowAnonymous: none -->
- **Security environment:** it runs inside the Umbraco site and uses Umbraco's backoffice sign-in. Every uSync management API endpoint needs a signed-in backoffice user with access to the Settings or uSync section. There are no anonymous endpoints.
<!-- uSyncPerformActionController.cs:71-78 -->
- Downloading the whole uSync folder as a zip needs an administrator.
<!-- SyncService.cs:223-225, 424-426 -->
- Imports and exports are written to the Umbraco log.
<!-- no HttpClient / IHttpClientFactory / WebRequest in the C# code -->
- uSync makes no outbound network connections.

## risks

<!-- ImportAtStartup default None: uSyncSettings.cs:94-97; ImportOnFirstBoot false: :193-194 -->
- **Imports overwrite the site.** An import replaces settings and content with what is in the files. Turning on import at startup (`ImportAtStartup`) or on first boot (`ImportOnFirstBoot`) makes this happen without anyone in the backoffice. Both are off by default. Back up the database before an import.
<!-- uSyncBackOfficeBuilderExtensions.cs:274-282 -->
- **Section access is powerful.** A backoffice user with the Settings or uSync section can import, and so change, the whole site. Give it to trusted users only.
<!-- WebhookSerializer.cs:261-268 -->
- **Secrets in webhook headers.** Webhook headers, including any authorisation tokens, are written to the files as plain text. Keep tokens out of webhook headers, or keep the uSync folder out of public source control.
<!-- IncludeUserInfo default false: uSync.Core/uSyncConstants.cs:140-141; ContentSerializer.cs:105-107 -->
- **Personal data.** With the `IncludeUserInfo` option on (off by default), content files record the email addresses of the editors who created and published each item.
<!-- uSync.BackOffice.Targets/buildTransitive/uSync.BackOffice.Targets.targets:3-5 -->
- **Deployed with the site.** The `uSync` folder is copied into the published site. A repository or deployment package that holds it holds everything above.

## secure-use

- Keep the `uSync` folder in a private repository, never in the web root.
- Leave `ImportAtStartup` and `ImportOnFirstBoot` off on live sites unless you deploy with them on purpose, and use the `usync.stop` file to stop startup imports when needed.
- Grant the uSync and Settings sections only to user groups that are trusted to change the site.
- Run a report before every import so you can see what will change.

## data-changes

<!-- ExportOnSave default All: uSyncSettings.cs:105-109 -->
By default uSync writes a file whenever an item is saved (`ExportOnSave`). Changing the folder settings (`RootFolder`, `Folders`) moves where these files go, which can put them somewhere served or shared. Changing the handler sets or turning on options such as `IncludeUserInfo` changes what data the files hold. Turning on startup or first-boot import lets files change the site without a backoffice user.

## decommission

<!-- key-value keys: Startup/SyncStartupStatusService.cs:20; Tracker/SyncTrackerService.cs:13; Services/SyncKeyMap.cs:27; migration plan: Boot/FirstBootMigration.cs:22-27; history: uSync.History/Service/SyncHistoryService.cs:73-77; import temp: Services/SyncActionService.cs:56-61; settings sections: uSyncBackOffice.cs:51-61 -->
1. Remove the `uSync` package (and any uSync add-ons) from the project and redeploy.
2. Delete the `uSync` folder from the site and from source control, including its history if it held anything sensitive.
3. Delete the temporary folders `uSync/FileImport` and `uSync/history` under the site's local temp path.
4. Remove the `uSync` section from `appsettings.json`.
5. uSync creates no database tables. It leaves a few rows in Umbraco's key-value table, whose keys start `uSync.` or `uSync_` (startup status, sync tracker, key map and the `uSync_FirstBoot` migration state), and a saved log query called "Find all uSync Log Entries". Delete them if you want no trace left. {unchecked}
6. Remove the uSync section from any user groups.

## integrators

uSync can be extended by other packages with handlers (`ISyncHandler`), serializers (`ISyncSerializer<T>`), value mappers (`ISyncMapper`) and notifications that fire before and after each import, export and report (for example `uSyncImportStartingNotification`, which can cancel an import). An extension that adds a handler is responsible for what its files contain: it should not write secrets or personal data without an option to leave them out. Extension documentation: [events](https://docs.jumoo.co.uk/usync/uSync/extending/events/) and [value mappers](https://docs.jumoo.co.uk/usync/uSync/extending/valuemappers/).

<!-- ISyncHandler.cs:20; ISyncSerializer.cs:20; ISyncMapper.cs:8; uSyncImportStartingNotification.cs:6 (CancelableuSyncBulkNotification) -->
