# Shared AI Scheduled Tasks and Project Subscriptions

A shared definition is an immutable published version; a project subscription remains a separate `ScheduleJob`. The prompt is not copied, and the subscription does not inherit the publishing project's credentials, bots, or execution records. Publishing a new version does not change existing subscriptions.

- `GET /api/shared-schedule-tasks`: lists the latest version of each published task as an array. Signed-in platform users can browse shared definitions.
- `GET /api/shared-schedule-tasks/{id}/versions`: returns the immutable definitions in descending version order; an unknown task returns 404.
- `POST /api/schedule-jobs/{id}/publish`: publishes a shared version from a standalone AI task. The caller must have write access to the source project. The body is `name, description, prompt, parameters, changeNote, baseVersion`. The first publish uses baseVersion=0, and later ones use the current latest version; a competing update returns 409. Trigger configurations and subscriptions cannot be published again.
- `PUT/POST /api/schedule-jobs`: a subscription sets `skipDispatch=true, sharedTaskId, sharedTaskVersion, parameterValues, projectId`. The version must be specified explicitly. Parameters are validated on save, and no copied prompt is stored. Name, schedule, model, enabled state, and notifications still belong to this project. On first creation, when the schedule or model is omitted, the defaults of the selected published version are used.
- An upgrade reuses the save endpoint and explicitly changes `sharedTaskVersion`. Parameters are re-validated against the new definition; there are no implicit upgrades. A running task keeps the version it started with, and later runs use the saved version.
- Reading, saving, running, and deleting a new subscription are checked against the target project's permissions, and execution uses the target project Owner's credentials. A publisher cannot gain write access to a subscribing project through a shared definition.

Parameter shape: `{name,label,type,required,default}`, where type is string/integer/number/boolean and all values are strings. The prompt uses `{{params.days}}`. There can be at most 20 parameters with unique names; an undefined or unknown parameter, a missing required one, or a type error returns 400. Defaults apply only to fields that were not submitted, and an explicit empty value cannot bypass the required check. The prompt itself has no length limit, substitution happens in a single pass, and template expressions inside parameter values are kept as written.

```json
{"name":"Stalled requirements check","prompt":"Check requirements that have not been updated for more than {{params.days}} days and summarize the actual results.","parameters":[{"name":"days","label":"Days stalled","type":"integer","required":true,"default":"3"}],"baseVersion":0,"changeNote":"Initial release"}
```

A published version stores only the task definition and the recommended schedule. Deleting the source task does not affect published versions or subscriptions, and versions are not trimmed by the retention window of the generic definition history. The first release does not provide version deletion, automatic upgrades, or inheritance of the execution identity.
