type Schema = Record<string, any>;
const str = { type: 'string' }, num = { type: 'integer' }, nullableNum = { type: ['integer', 'null'] };
const anyObject = { type: 'object', additionalProperties: true };
const object = (properties: Schema, required = Object.keys(properties)): Schema => ({ type: 'object', properties, required });
const array = (items: Schema): Schema => ({ type: 'array', items });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const pointers = { type: 'object', additionalProperties: { type: 'integer', minimum: 1 } };
const revisionProperties = { entry_id: str, revision: num, model_id: str, model_version: num, data: anyObject, created_at: str, actor: str, source: object({entry:str,revision:num,field_base:str}) };
const revisionRequired = ['entry_id','revision','model_id','model_version','data','created_at'];
export const responseSchemas: Schema = {
  ReleaseReview: object({id:str,state:str,ready:{type:'boolean'},blockers:array(object({code:str,message:str})),checked_at:str}),
  AgentContext: object({identity:ref('Principal'),require_publication_approval:{type:'boolean'},models:array(anyObject),limits:anyObject,workflow:array(anyObject),rules:array(str),recovery:anyObject}),
  AgentReview: object({id:str,state:str,valid:{type:'boolean'},validation_scope:str,errors:array(anyObject),changes:array(anyObject),receipt:{type:['object','null']},next:anyObject,publication:str}),
  ModelTypes: object({language:{const:'typescript'},source:str}),
  ModelContract: object({model:str,version:num,input_schema:anyObject}),
  ContentVersion: object({version:str}),
  Observability: object({requests:anyObject,queues:array(anyObject),publication:array(anyObject),expiration:array(anyObject)}),
  Retention: object({idempotency_deleted:num,retry_window_days:num}),
  Bundle: object({format:{const:'supacms-content-v1'},models:array(anyObject),entries:array(anyObject)}),
  AssetFamily: object({id:str,version:num,items:array(ref('Asset'))},['id','version']),
  AssetUsage: object({items:array(anyObject)}),
  Duplicates: object({exact:{const:false},items:array(anyObject)}),
  Cleanup: object({asset_id:str,requested_at:str,remove_after:str,completed_at:{type:['string','null']}}),
  Removed: object({removed:array(str)}),
  Page: object({items:array(anyObject),next_cursor:{type:['string','integer','null']} }),
  Locale: object({code:str,fallback:{type:['string','null']}}),
  Locales: object({items:array(ref('Locale'))}),
  Translation: object({id:str,locale:str,translation_key:str}),
  Archived: object({id:str,archived:{type:'boolean'}}),
  Query: object({items:array(ref('Revision')),total:num,next_cursor:{type:['string','null']},included:anyObject,links:anyObject,preview:object({session:str,mode:{enum:['live','snapshot']},release:{type:['string','null']}})},['items','total','next_cursor','included','links']),
  Resolved: object({entry:ref('Revision'),redirect:{type:'boolean'},path:str,preview:object({session:str,mode:{enum:['live','snapshot']},release:{type:['string','null']}})},['entry','redirect','path']),
  Identity: object({id:str,subject:str,scopes:array(str),models:{type:['array','null'],items:str},policy:anyObject}),
  CredentialPolicy: object({id:str,policy:anyObject}),
  Revision: object(revisionProperties, revisionRequired),
  Draft: object({ ...revisionProperties, published_revision: nullableNum }, [...revisionRequired, 'published_revision']),
  EntryPage: object({ items: array(ref('Revision')), next_cursor: { type: ['string','null'] } }),
  Model: object({ id: str, version: num, schema: anyObject }),
  ModelVersion: object({ model_id: str, version: num, schema: anyObject, created_at: str }),
  Models: object({ items: array(ref('ModelVersion')) }),
  Principal: object({ id: str, scopes: array(str), models: {type:['array','null'],items:str} }),
  PreviewTargets: object({items:array(ref('PreviewTarget'))}),
  PreviewContext: object({session:str,mode:{enum:['live','snapshot']},release:{type:['string','null']},entry:str,expires_at:str,path:{type:['string','null']},locale:{type:['string','null']}}),
  PreviewTarget: object({ id: str, url: str }),
  PreviewSession: object({ id: str, entry: str, release: { type: ['string','null'] }, mode: { enum: ['live','snapshot'] }, launch_url: str, expires_at: str, code_expires_in: num }),
  PreviewExchange: object({ id: str, mode: { enum: ['live','snapshot'] }, entry_id: str, expires_at: str, token: str }),
  PreviewContent: object({ ...revisionProperties, preview: object({ session: str, mode: { enum: ['live','snapshot'] }, release: { type: ['string','null'] } }), source: object({ entry: str, revision: num, field_base: str }) }, [...revisionRequired, 'preview', 'source']),
  Revocation: object({ id: str, revoked: { const: true } }),
  ChangesetResult: object({ id: str, state: { const: 'committed' }, entries: array(object({ entry: str, revision: num, model_version: num })) }),
  Changeset: object({ id: str, operations: array(object({ action: { enum: ['entry.create','entry.replace'] }, entry: str, model: str, model_version: num, expected_revision: nullableNum, before: {}, data: anyObject })), state: { enum: ['proposed','committed'] }, result: { anyOf: [ref('ChangesetResult'), { type: 'null' }] }, actor: str, created_at: str }),
  Validation: object({ id: str, valid: { type: 'boolean' }, errors: array(anyObject), state: str, result: ref('ChangesetResult') }, ['id','valid','errors']),
  Diff: object({ id: str, entries: array(object({ entry: str, expected_revision: nullableNum, changes: array(object({ op: { enum: ['add','remove','replace'] }, path: str, before: {}, after: {} }, ['op','path'])) })) }),
  Release: object({ id: str, baseline: pointers, state: { enum: ['staged','published'] }, actor: str, created_at: str, published_at: { type: ['string','null'] }, entries: array(object({ entry: str, revision: num, expected_published_revision: nullableNum })) }),
  Error: object({ error: object({ code: str, message: str, details: {} }, ['code','message']) }),
  Schedule: object({ release_id: str, version: num, status: { enum: ['scheduled','cancelled','published','failed'] }, scheduled_for: str, requested_time: str, next_attempt_at: str, actor: str, attempts: num, last_error: { type: ['object','null'] }, completed_at: { type: ['string','null'] }, updated_at: str }),
  SchedulePage: object({ items: array(ref('Schedule')), next_cursor: { type: ['string','null'] } }),
  Component: object({id:str,version:num,schema:anyObject,created_at:str}),
  Components: object({items:array(ref('Component'))}),
  References: object({outgoing:array(object({path:str,target_id:str})),incoming:array(object({entry_id:str,path:str}))}),
  Credential: object({id:str,token:str,scopes:array(str),models:{type:['array','null'],items:str}}),
  Policy: object({require_approval:{type:'boolean'},version:num}),
  Approval: object({release_id:str,actor:str,approved_at:str,revoked:{type:'boolean'}}),
  Asset: object({id:str,bucket:str,path:str,mime_type:str,size:num,metadata:anyObject,state:{enum:['pending','ready']},etag:{type:['string','null']},actor:str,created_at:str}),
  AssetPage: object({items:array(ref('Asset')),next_cursor:{type:['string','null']}}),
  WebhookPage: object({items:array(object({id:str,url:str,topics:array(str),enabled:{type:'boolean'},created_at:str})),next_cursor:{type:['string','null']}}),
  ExpirationPage: object({items:array(ref('Expiration')),next_cursor:{type:['string','null']}}),
  UploadURL: object({signedUrl:str,token:str,path:str}),
  AssetURL: object({id:str,url:str,expires_in:num}),
  Webhook: object({id:str,url:str,topics:array(str),secret:str}),
  Disabled: object({id:str,enabled:{const:false}}),
  Events: object({items:array(object({id:str,type:str,resource:str,detail:anyObject,occurred_at:str})),next_cursor:{type:['string','null']}}),
  Deliveries: object({items:array(object({id:str,event_id:str,webhook_id:str,state:{enum:['pending','delivered','failed']},attempts:num,last_status:nullableNum,last_error:{type:['string','null']}})),next_cursor:{type:['string','null']}}),
  Retry: object({id:str,requeued:num}),
  Unpublished: object({id:str,state:{const:'unpublished'}}),
  Expiration: object({release_id:str,version:num,status:{enum:['scheduled','cancelled','unpublished','failed']},scheduled_for:str,actor:str,attempts:num,next_attempt_at:str,last_error:{type:['object','null']},completed_at:{type:['string','null']},updated_at:str}),
};

const mapping: Record<string, string> = {
  'GET /v1/releases/{id}/review':'ReleaseReview',
  'POST /v1/content/query':'Query','POST /v1/query':'Query','POST /v1/preview/query':'Query','POST /v1/content/resolve':'Resolved','POST /v1/preview/resolve':'Resolved','POST /v1/entries/{id}/patch':'Revision','POST /v1/identities':'Identity','PUT /v1/credentials/{id}/policy':'CredentialPolicy',
  'GET /v1/models/types':'ModelTypes','GET /v1/models/{id}/contract':'ModelContract',
  'GET /v1/content-version':'ContentVersion','GET /v1/observability':'Observability','POST /v1/maintenance/retention':'Retention',
  'POST /v1/environment/export':'Bundle','POST /v1/environment/import':'Changeset','PUT /v1/asset-families/{id}':'AssetFamily','GET /v1/asset-families/{id}':'AssetFamily','GET /v1/assets/{id}/usage':'AssetUsage','GET /v1/assets/{id}/duplicates':'Duplicates','POST /v1/assets/{id}/abandon':'Cleanup','POST /v1/maintenance/assets':'Removed',
  'GET /v1/locales':'Locales','PUT /v1/locales/{id}':'Locale','PUT /v1/entries/{id}/locale':'Translation','POST /v1/entries/{id}/archive':'Archived','POST /v1/entries/{id}/unarchive':'Archived','GET /v1/entries/{id}/history':'Page','GET /v1/archives':'Page','GET /v1/audit':'Page','GET /v1/releases':'Page','POST /v1/migrations/propose':'Changeset',
  'GET /v1/assets':'AssetPage','GET /v1/webhooks':'WebhookPage','GET /v1/release-expirations':'ExpirationPage',
  'GET /v1/agent/context':'AgentContext','GET /v1/changesets/{id}/review':'AgentReview',
  'GET /v1/me': 'Principal', 'GET /v1/models': 'Models', 'POST /v1/models': 'Model',
  'GET /v1/models/{id}/versions/{version}': 'ModelVersion', 'POST /v1/models/{id}/versions': 'Model',
  'GET /v1/entries': 'EntryPage', 'GET /v1/content': 'EntryPage', 'POST /v1/entries': 'Revision',
  'GET /v1/entries/{id}': 'Draft', 'PUT /v1/entries/{id}': 'Revision',
  'GET /v1/entries/{id}/revisions/{revision}': 'Revision', 'POST /v1/entries/{id}/restore': 'Revision',
  'POST /v1/entries/{id}/publish': 'Revision', 'GET /v1/content/{id}': 'Revision',
  'GET /v1/preview-targets':'PreviewTargets', 'GET /v1/preview/context':'PreviewContext', 'POST /v1/preview/version':'ContentVersion',
  'POST /v1/preview-targets': 'PreviewTarget', 'POST /v1/preview-sessions': 'PreviewSession',
  'POST /v1/preview-exchanges': 'PreviewExchange', 'GET /v1/preview/content/{id}': 'PreviewContent',
  'POST /v1/preview-sessions/{id}/revoke': 'Revocation',
  'POST /v1/changesets': 'Changeset', 'GET /v1/changesets/{id}': 'Changeset',
  'GET /v1/changesets/{id}/diff': 'Diff', 'POST /v1/changesets/{id}/validate': 'Validation',
  'POST /v1/changesets/{id}/commit': 'ChangesetResult',
  'POST /v1/releases': 'Release', 'GET /v1/releases/{id}': 'Release', 'POST /v1/releases/{id}/publish': 'Release',
  'POST /v1/releases/{id}/schedule': 'Schedule', 'GET /v1/releases/{id}/schedule': 'Schedule',
  'POST /v1/releases/{id}/schedule/cancel': 'Schedule', 'GET /v1/release-schedules': 'SchedulePage',
  'POST /v1/components':'Component','GET /v1/components':'Components','GET /v1/entries/{id}/references':'References',
  'POST /v1/credentials':'Credential','POST /v1/credentials/{id}/revoke':'Revocation',
  'GET /v1/policy':'Policy','PUT /v1/policy':'Policy',
  'POST /v1/releases/{id}/approve':'Approval','GET /v1/releases/{id}/approval':'Approval','POST /v1/releases/{id}/approval/revoke':'Approval',
  'POST /v1/assets':'Asset','GET /v1/assets/{id}':'Asset','POST /v1/assets/{id}/finalize':'Asset',
  'POST /v1/assets/{id}/upload-url':'UploadURL','GET /v1/assets/{id}/url':'AssetURL','GET /v1/content/assets/{id}/url':'AssetURL','GET /v1/preview/assets/{id}/url':'AssetURL',
  'POST /v1/webhooks':'Webhook','POST /v1/webhooks/{id}/disable':'Disabled','GET /v1/events':'Events','GET /v1/webhooks/{id}/deliveries':'Deliveries','POST /v1/webhooks/{id}/retry':'Retry',
  'POST /v1/releases/{id}/unpublish':'Unpublished','POST /v1/releases/{id}/expiration':'Expiration','GET /v1/releases/{id}/expiration':'Expiration','POST /v1/releases/{id}/expiration/cancel':'Expiration',
};
export function attachResponses(paths: Schema) {
  for (const [path, methods] of Object.entries(paths)) {
    for (const [method, operation] of Object.entries(methods as Schema)) {
      const name = mapping[`${method.toUpperCase()} ${path}`];
      if (!name) throw new Error(`Missing response contract for ${method} ${path}`);
      (operation as Schema).responses['200'].content['application/json'].schema = ref(name);
    }
  }
}
