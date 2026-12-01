# SIR Media Upload

Media upload web app for Smart Incident Reporting

## Provenance detection spike

The spike defaults to enabled for supported photo uploads after malware scanning.
Set `PROVENANCE_DETECTION_ENABLED=false` to disable it; leaving it unset enables
the check. It uses the existing AI APIM host
and credentials. APIM must expose
`/contentsafety/provenance:detect` and `/contentsafety/provenance/operations/{id}`
for API version `2026-07-01-preview`. Confirm the routes, preview availability
and permissions in the target environment when testing. These routes have not
been verified against the deployed APIM service. If unavailable, the page shows
that the check could not be completed.

The check uses a short-lived read SAS, so `AZURE_STORAGE_ACCESS_KEY` and storage
support for shared-key SAS are required. The Content Safety service must be able
to reach the storage account. Detection runs on the malware-cleared original,
before conversion. JPEG, PNG, GIF and WebP are supported; other formats are
shown as unsupported. Results appear only on the Your photos page and do not
affect moderation or the submitted report.

The original is temporarily retained under `quarantine/provenance/` while the
asynchronous operation runs. It is deleted when the result is retrieved, the
photo is removed, or the upload completes. Configure a storage lifecycle rule
to expire abandoned blobs under that prefix, including for expired sessions or
failed deletions. A check times out after 10 minutes when the page is polled.
No detected provenance is not evidence that an image is not AI-generated.

## License

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

>Contains public sector information licensed under the Open Government Licence v3.0.

### About the license

The Open Government Licence (OGL) v3.0 was developed by the The National Archives to enable information providers in the public sector to license the use and re-use of their information under a common open licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.