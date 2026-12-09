/* Navi Infosys CRM — Cloudflare Pages Functions + D1 */
const CRM = {
  VERSION: '2.0.0',
  SHEETS: {
    LEADS: ['leadId','name','contact','email','division','interestedIn','source','priority','status','assignedTo','createdAt','createdBy','updatedAt','updatedBy','nextFollowupAt','lastActivityAt','lostReason','paymentStatus','remarks','customJson','archived'],
    USERS: ['userId','name','email','passwordHash','salt','role','divisionAccess','permissionsJson','active','createdAt','updatedAt','deletedAt'],
    ACTIVITIES: ['activityId','leadId','type','remark','createdAt','createdBy','createdByName','fromStatus','toStatus'],
    FOLLOWUPS: ['followupId','leadId','dueAt','type','note','status','createdBy','createdAt','completedAt','completedBy'],
    ASSIGNMENT_HISTORY: ['assignmentId','leadId','fromUserId','toUserId','changedBy','reason','createdAt'],
    SETTINGS: ['key','value','division','updatedAt','updatedBy'],
    CUSTOM_FIELDS: ['fieldId','label','division','type','required','visible','section','optionsJson','sortOrder','active'],
    FIELD_CONFIG: ['fieldKey','label','division','required','visible','section','sortOrder','type','optionsJson'],
    CUSTOM_FIELD_VALUES: ['leadId','fieldId','value','updatedAt'],
    IMPORT_LOGS: ['importId','division','filename','total','created','duplicates','invalid','createdBy','createdAt'],
    AUDIT_LOGS: ['auditId','userId','action','entityType','entityId','details','createdAt'],
    SESSIONS: ['tokenHash','userId','expiresAt','createdAt','active'],
    DIVISIONS: ['divisionId','name','active'],
    SOURCES: ['sourceId','name','division','active'],
    STATUSES: ['statusId','name','division','sortOrder','active','isFinal'],
    LOST_REASONS: ['reasonId','name','division','active']
  }
};
let STORE = null;

export async function onRequestPost({ request, env }) {
  try {
    if (!env.DB) return json({ok:false,error:'D1 binding DB is missing. Add the DB binding and redeploy Pages.'},503);
    const body = await request.json();

if(body.action==='checkNewLeads'){
  const latestLeadId=await checkNewLeads_(env.DB,body.token);
  return json({ok:true,data:{latestLeadId},version:CRM.VERSION});
}

    
    await initStore(env.DB);
    let result;
    try { result = await route_(String(body.action||''), body, env); }
    catch (err) { throw err; }
    await flushStore(env.DB);


if(
  (body.action==='permanentlyDeleteLead' && result?.leadId) ||
  (body.action==='permanentlyDeleteLeads' && result?.leadIds?.length)
){
  const ids=body.action==='permanentlyDeleteLead'
    ? [result.leadId]
    : result.leadIds;

  for(const id of ids){
    await env.DB.prepare(
      "DELETE FROM crm_records WHERE table_name='LEADS' AND record_id=?"
    ).bind(id).run();

    await env.DB.prepare(
      "DELETE FROM crm_records WHERE table_name='ACTIVITIES' AND json_extract(data_json,'$.leadId')=?"
    ).bind(id).run();
  }
}

if(body.action==='saveLead' && !body.lead?.leadId && result?.leadId){
  await env.DB.prepare(
    "INSERT OR REPLACE INTO crm_meta (key,value) VALUES ('latest_lead_id',?)"
  ).bind(result.leadId).run();
}
    
    return json({ok:true,data:result,version:CRM.VERSION});
  } catch (err) {
    return json({ok:false,error:err?.message||'Request failed.'},400);
  } finally { STORE = null; }
}
export async function onRequestGet({ env }) {
  return json({ok:true,service:'Navi Infosys CRM API',version:CRM.VERSION,backend:'Cloudflare D1'});
}
function json(data,status=200){
  return new Response(JSON.stringify(data),{
    status,
    headers:{
      'Content-Type':'application/json; charset=utf-8',
      'Cache-Control':'no-store'
    }
  });
}

async function checkNewLeads_(DB,token){
  if(!token)throw new Error('Please log in.');

  const tokenHash=await hash_(token,'navy-session-v2');

  const sr=await DB.prepare(
    "SELECT data_json FROM crm_records WHERE table_name='SESSIONS' AND record_id=?"
  ).bind(tokenHash).first();

  const s=sr?JSON.parse(sr.data_json):null;

  if(!s||String(s.active)==='false'||new Date(s.expiresAt).getTime()<Date.now()){
    throw new Error('Your session expired. Please log in again.');
  }

  const ur=await DB.prepare(
    "SELECT data_json FROM crm_records WHERE table_name='USERS' AND record_id=?"
  ).bind(s.userId).first();

  const u=ur?JSON.parse(ur.data_json):null;

  if(!u||u.deletedAt||String(u.active)==='false'){
    throw new Error('Account inactive.');
  }

  const marker=await DB.prepare(
    "SELECT value FROM crm_meta WHERE key='latest_lead_id'"
  ).first();

  return marker?.value||'';
}



const KEY_FIELDS={LEADS:'leadId',USERS:'userId',ACTIVITIES:'activityId',FOLLOWUPS:'followupId',ASSIGNMENT_HISTORY:'assignmentId',SETTINGS:'key',CUSTOM_FIELDS:'fieldId',FIELD_CONFIG:'fieldKey',CUSTOM_FIELD_VALUES:'leadId',IMPORT_LOGS:'importId',AUDIT_LOGS:'auditId',SESSIONS:'tokenHash',DIVISIONS:'divisionId',SOURCES:'sourceId',STATUSES:'statusId',LOST_REASONS:'reasonId'};
async function initStore(DB){
  await DB.prepare(`CREATE TABLE IF NOT EXISTS crm_records (table_name TEXT NOT NULL, record_id TEXT NOT NULL, data_json TEXT NOT NULL, PRIMARY KEY(table_name,record_id))`).run();
  await DB.prepare(`CREATE INDEX IF NOT EXISTS idx_crm_records_table ON crm_records(table_name)`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS crm_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`).run();
  STORE={DB,tables:{},dirty:new Set()};
  for(const [name,headers] of Object.entries(CRM.SHEETS)){
    const rs=await DB.prepare('SELECT data_json FROM crm_records WHERE table_name=?').bind(name).all();
    STORE.tables[name]={headers:[...headers],rows:(rs.results||[]).map(x=>JSON.parse(x.data_json)),dirtyRows:new Set()};
  }
  if(!STORE.tables.DIVISIONS.rows.length){
    append_(db_().getSheetByName('DIVISIONS'),{divisionId:'service',name:'Service',active:true});
    append_(db_().getSheetByName('DIVISIONS'),{divisionId:'academic',name:'Navi Infosys Academy',active:true});
  }
  if(!STORE.tables.SOURCES.rows.length){
    [['facebook','Facebook'],['instagram','Instagram'],['tiktok','TikTok'],['referral','Referral'],['walkin','Walk-in'],['website','Website / Form'],['whatsapp','WhatsApp'],['other','Other']].forEach(([sourceId,name])=>append_(db_().getSheetByName('SOURCES'),{sourceId,name,division:'both',active:true}));
  }
  if(!STORE.tables.STATUSES.rows.length){
    [['new','New',1,false],['contacted','Contacted',2,false],['interested','Interested',3,false],['followup','Follow-up',4,false],['converted','Converted',5,true],['lost','Lost',6,true]].forEach(([statusId,name,sortOrder,isFinal])=>append_(db_().getSheetByName('STATUSES'),{statusId,name,division:'both',sortOrder,active:true,isFinal}));
  }
  if(!STORE.tables.LOST_REASONS.rows.length){
    [['no-response','No response'],['price','Price / budget'],['competitor','Chose another provider'],['not-needed','No longer required'],['timing','Timing not suitable'],['other','Other']].forEach(([reasonId,name])=>append_(db_().getSheetByName('LOST_REASONS'),{reasonId,name,division:'both',active:true}));
  }
  if(!STORE.tables.FIELD_CONFIG.rows.length){
    [['name','Name','essential',1,'text',true],['contact','Contact','essential',2,'tel',true],['email','Email','essential',3,'email',false],['interestedIn','Interested in','essential',4,'text',false],['source','Lead source','additional',1,'select',false],['priority','Priority','additional',2,'select',false],['assignedTo','Assigned employee','additional',3,'select',false],['nextFollowupAt','Next follow-up','additional',4,'datetime-local',false],['remarks','Initial remarks','additional',5,'textarea',false]].forEach(([fieldKey,label,section,sortOrder,type,required])=>append_(db_().getSheetByName('FIELD_CONFIG'),{fieldKey,label,division:'both',required,visible:true,section,sortOrder,type,optionsJson:'[]'}));
  }
}
async function flushStore(DB){
  for(const [name,table] of Object.entries(STORE.tables)){
    if(!table.dirtyRows.size)continue;
    const key=KEY_FIELDS[name],indices=[...table.dirtyRows].filter(i=>i>=0&&i<table.rows.length);
    for(let i=0;i<indices.length;i+=80){
      const batch=indices.slice(i,i+80).map(index=>{const row=table.rows[index];return DB.prepare('INSERT OR REPLACE INTO crm_records(table_name,record_id,data_json) VALUES(?,?,?)').bind(name,String(row[key]),JSON.stringify(row));});
      if(batch.length)await DB.batch(batch);
    }
  }
}
function db_(){return {getSheetByName(name){if(!STORE.tables[name])return null;return new MemorySheet(name,STORE.tables[name]);}}}
class MemorySheet{
  constructor(name,table){this.name=name;this.table=table;}
  getName(){return this.name} getLastColumn(){return this.table.headers.length} getLastRow(){return this.table.rows.length+1}
  getDataRange(){return this.getRange(1,1,this.getLastRow(),this.getLastColumn())}
  appendRow(values){const row={};this.table.headers.forEach((h,i)=>row[h]=values[i]??'');this.table.rows.push(row);this.mark();}
  getRange(r,c,nr=1,nc=1){return new MemoryRange(this,r,c,nr,nc)}
  mark(){for(let i=0;i<this.table.rows.length;i++)this.table.dirtyRows.add(i)}
  markRow(index){this.table.dirtyRows.add(index)}
}
class MemoryRange{
  constructor(sheet,r,c,nr,nc){Object.assign(this,{sheet,r,c,nr,nc})}
  getValues(){const out=[];for(let i=0;i<this.nr;i++){const row=[];for(let j=0;j<this.nc;j++){const rr=this.r+i,cc=this.c+j;row.push(rr===1? (this.sheet.table.headers[cc-1]??'') : (this.sheet.table.rows[rr-2]?.[this.sheet.table.headers[cc-1]]??''));}out.push(row)}return out}
  setValues(values){for(let i=0;i<values.length;i++){const rr=this.r+i;if(rr===1){values[i].forEach((v,j)=>{if(v!==undefined)this.sheet.table.headers[this.c+j-1]=String(v)});continue;}let obj=this.sheet.table.rows[rr-2];if(!obj){obj={};this.sheet.table.rows[rr-2]=obj;}values[i].forEach((v,j)=>{const key=this.sheet.table.headers[this.c+j-1];if(key)obj[key]=v;});}for(let i=0;i<values.length;i++)if(this.r+i>=2)this.sheet.markRow(this.r+i-2);return this}
  setValue(v){return this.setValues([[v]])} getValue(){return this.getValues()[0][0]}
  createTextFinder(value){const self=this;return {matchEntireCell(){return this},findNext(){const col=self.c-1;for(let i=0;i<self.sheet.table.rows.length;i++)if(String(self.sheet.table.rows[i]?.[self.sheet.table.headers[col]]??'')===String(value))return {getRow:()=>i+2};return null;}}}
  setFontWeight(){return this} setBackground(){return this} setFontColor(){return this}
}
function constantTimeEqual_(a,b){a=String(a||'');b=String(b||'');if(a.length!==b.length)return false;let x=0;for(let i=0;i<a.length;i++)x|=a.charCodeAt(i)^b.charCodeAt(i);return x===0}
async function digestHex(s){const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(s)));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('')}
async function passwordHash_(password,salt){const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(String(password)),'PBKDF2',false,['deriveBits']);const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(String(salt)),iterations:100000,hash:'SHA-256'},key,256);return [...new Uint8Array(bits)].map(x=>x.toString(16).padStart(2,'0')).join('')}
async function hash_(s,salt){return digestHex(String(salt)+'|'+String(s))}

async function route_(a,b,env){
  if(a==='setupStatus')return {configured:(await STORE.DB.prepare("SELECT value FROM crm_meta WHERE key='setup_complete'").first())?.value==='yes',username:env.INITIAL_ADMIN_USERNAME||'shoaib.naviinfosys@gmail.com'};
  if(a==='setupAdmin')return setupAdmin_(b,env);
  if(a==='recoverAdmin')return recoverAdmin_(b,env);
  if(a==='login')return login_(b);
  if(a==='changeMyPassword'){const u=await auth_(b.token);return changeMyPassword_(u,b)}
  if(a==='updateMyAccount'){const u=await auth_(b.token);return updateMyAccount_(u,b)}
  if(a==='bootstrap'){const u=await auth_(b.token);return bootstrap_(u)}
  const user=await auth_(b.token);
  switch(a){
    case 'logout':return logout_(b.token);
    case 'listLeads':return listLeads_(user,b);
    case 'getLeadDetails':{const l=getLead_(b.leadId);ensureLeadAccess_(user,l,false);return {lead:{...l,...scoreLead_(l,getScoringConfig_())},activities:activitiesFor_(l.leadId),followups:rows_('FOLLOWUPS').filter(x=>x.leadId===l.leadId).sort((a,b)=>new Date(a.dueAt)-new Date(b.dueAt))};}
    case 'saveLead':return await saveLead_(user,b.lead||{});
    case 'deleteLead':return deleteLead_(user,b);

case 'moveLeadToDeleted':return moveLeadToDeleted_(user,b);

      case 'moveLeadsToDeleted':return moveLeadsToDeleted_(user,b);


case 'listDeletedLeads':return listDeletedLeads_(user);


      case 'restoreDeletedLead':return restoreDeletedLead_(user,b);


      case 'restoreDeletedLeads':return restoreDeletedLeads_(user,b);

case 'permanentlyDeleteLead':return permanentlyDeleteLead_(user,b);




      case 'permanentlyDeleteLeads':return permanentlyDeleteLeads_(user,b);
      
      
    case 'addActivity':return addActivity_(user,b);
    case 'updateStage':return updateStage_(user,b);
    case 'saveFollowup':return saveFollowup_(user,b);
    case 'completeFollowup':return completeFollowup_(user,b);
    case 'takeover':return takeover_(user,b);
    case 'bulkAssign':return bulkAssign_(user,b);
    case 'previewImport':return previewImport_(user,b);
    case 'importLeads':return importLeads_(user,b);
    case 'exportLeads':return exportLeads_(user,b);
    case 'saveUser':return saveUser_(user,b);
    case 'resetUserPassword':return resetUserPassword_(user,b);
    case 'setUserActive':return setUserActive_(user,b);
    case 'deleteUser':return deleteUser_(user,b);
    case 'saveLeadViews':return saveLeadViews_(user,b);
    case 'listUsers':requireAdmin_(user);return activeUsers_();
    case 'saveSettings':return saveSettings_(user,b);
    case 'saveFieldConfig':return saveFieldConfig_(user,b);
    case 'saveCustomField':return saveCustomField_(user,b);
    case 'saveReference':return saveReference_(user,b);
    case 'audit':requireAdmin_(user);return rows_('AUDIT_LOGS').slice(-300).reverse();
    case 'createBackup':requireAdmin_(user);return createBackup_(env,user);
    default:throw new Error('Unknown action: '+a);
  }
}
async function setupAdmin_(b,env){
  const configured=await STORE.DB.prepare("SELECT value FROM crm_meta WHERE key='setup_complete'").first();if(configured?.value==='yes')throw new Error('Initial administrator setup has already been completed.');
  if(!env.ADMIN_SETUP_SECRET||!constantTimeEqual_(b.setupSecret,env.ADMIN_SETUP_SECRET))throw new Error('Invalid setup key. Check ADMIN_SETUP_SECRET in Cloudflare.');
  const username=String(env.INITIAL_ADMIN_USERNAME||'shoaib.naviinfosys@gmail.com').trim().toLowerCase(),password=String(b.password||'');if(password.length<10)throw new Error('Choose a password with at least 10 characters.');
  const salt=crypto.randomUUID(),rec={userId:id_('USR'),name:'Shoaib',email:username,passwordHash:await passwordHash_(password,salt),salt,role:'admin',divisionAccess:'service,academic',permissionsJson:'{}',active:true,createdAt:now_(),updatedAt:now_(),deletedAt:''};append_(db_().getSheetByName('USERS'),rec);
  await flushStore(STORE.DB);
  await STORE.DB.prepare("INSERT OR REPLACE INTO crm_meta(key,value) VALUES('setup_complete','yes')").run();
  return {success:true,message:'Administrator created. Remove ADMIN_SETUP_SECRET from Cloudflare after setup, then sign in.'};
}
async function recoverAdmin_(b,env){
  if(!env.ADMIN_RECOVERY_SECRET||!constantTimeEqual_(b.recoverySecret,env.ADMIN_RECOVERY_SECRET))throw new Error('Invalid recovery secret.');
  const username=String(b.username||'').trim().toLowerCase(),password=String(b.password||'');if(password.length<10)throw new Error('New password must contain at least 10 characters.');
  const sh=db_().getSheetByName('USERS'),u=sh.table.rows.find(x=>x.email===username&&x.role==='admin'&&!x.deletedAt);if(!u)throw new Error('Administrator account not found.');u.salt=crypto.randomUUID();u.passwordHash=await passwordHash_(password,u.salt);u.updatedAt=now_();sh.mark();revokeUserSessions_(u.userId);return {success:true,message:'Administrator password reset. Sign in with your new password.'};
}
async function login_(b){
  const username=String(b.username||b.email||'').trim().toLowerCase(),pass=String(b.password||'');const u=STORE.tables.USERS.rows.find(x=>x.email===username&&!x.deletedAt&&String(x.active)!=='false');
  if(!u||await passwordHash_(pass,u.salt)!==u.passwordHash)throw new Error('Incorrect username or password.');
  const token=crypto.randomUUID()+crypto.randomUUID(),expires=new Date(Date.now()+12*60*60*1000).toISOString();append_(db_().getSheetByName('SESSIONS'),{tokenHash:await hash_(token,'navy-session-v2'),userId:u.userId,expiresAt:expires,createdAt:now_(),active:true});audit_(u,'LOGIN','USER',u.userId,'Login successful');return {token,user:safeUser_(u)};
}
async function auth_(token){if(!token)throw new Error('Please log in.');const h=await hash_(token,'navy-session-v2'),s=STORE.tables.SESSIONS.rows.find(x=>x.tokenHash===h);if(!s||String(s.active)==='false'||new Date(s.expiresAt).getTime()<Date.now())throw new Error('Your session expired. Please log in again.');const u=STORE.tables.USERS.rows.find(x=>x.userId===s.userId);if(!u||u.deletedAt||String(u.active)==='false')throw new Error('Account inactive.');return u}
async function logout_(token){const h=await hash_(token,'navy-session-v2'),s=STORE.tables.SESSIONS.rows.find(x=>x.tokenHash===h);if(s){s.active=false;db_().getSheetByName('SESSIONS').mark()}return true}
async function changeMyPassword_(u,b){const old=String(b.currentPassword||''),next=String(b.newPassword||'');if(next.length<10)throw new Error('New password must contain at least 10 characters.');if(await passwordHash_(old,u.salt)!==u.passwordHash)throw new Error('Current password is incorrect.');u.salt=crypto.randomUUID();u.passwordHash=await passwordHash_(next,u.salt);u.updatedAt=now_();db_().getSheetByName('USERS').mark();revokeUserSessions_(u.userId);return {success:true}}
function bootstrap_(u){return {user:safeUser_(u),backup:{enabled:settingValue_('backupEnabled',false),frequency:settingValue_('backupFrequency','daily')},interests:{
  service:settingValue_('serviceInterests',['Digital Marketing','Social Media Management','Meta Ads','SEO','Website Development','Software Development','Graphic Design']),
  academic:settingValue_('academicInterests',['Digital Marketing','Video Editing','Graphic Design','UI/UX Design','Web Development','AI Tools & Automation'])
},statuses:rows_('STATUSES').filter(x=>String(x.active)!=='false'),sources:rows_('SOURCES').filter(x=>String(x.active)!=='false'),lostReasons:rows_('LOST_REASONS').filter(x=>String(x.active)!=='false'),customFields:rows_('CUSTOM_FIELDS').filter(x=>String(x.active)!=='false'),fieldConfig:rows_('FIELD_CONFIG'),divisions:rows_('DIVISIONS').map(x=>({...x,active:divisionEnabled_(x.divisionId)})),users:u.role==='admin'||u.role==='manager'?activeUsers_():[],leadViews:getSavedLeadViews_(),scoring:getScoringConfig_(),leads:listLeads_(u,{division:'all',view:'dashboard'})}}
function safeUser_(u){return {userId:u.userId,name:u.name,email:u.email,username:u.email,role:u.role,divisionAccess:u.divisionAccess,permissions:parse_(u.permissionsJson,{}),active:String(u.active)!=='false'}}
function activeUsers_(){return rows_('USERS').filter(x=>!x.deletedAt).map(safeUser_)}
async function saveUser_(u,b){requireAdmin_(u);const x=b.user||{},username=String(x.username||x.email||'').trim().toLowerCase();if(!x.name||!username||!x.role)throw new Error('Name, username and role are required.');const sh=db_().getSheetByName('USERS'),old=x.userId?findBy_(sh,'userId',x.userId):null;if(old&&old.deletedAt)throw new Error('Deleted employee accounts cannot be edited.');if(old&&old.role==='admin'&&(x.role!=='admin'||x.active===false))throw new Error('System administrator accounts are protected.');if(sh.table.rows.some(r=>r.email===username&&r.userId!==x.userId))throw new Error('That username is already in use.');const salt=x.password?crypto.randomUUID():(old?.salt||crypto.randomUUID());const rec={...old,...x,userId:x.userId||id_('USR'),email:username,salt,passwordHash:x.password?await passwordHash_(x.password,salt):(old?old.passwordHash:''),active:x.active!==false,createdAt:old?old.createdAt:now_(),updatedAt:now_(),permissionsJson:JSON.stringify(x.permissions||{})};if(!old&&!x.password)throw new Error('Set an initial password for the new user.');upsert_(sh,'userId',rec.userId,rec);audit_(u,old?'UPDATE_USER':'CREATE_USER','USER',rec.userId,'User saved');return safeUser_(rec)}
async function resetUserPassword_(u,b){requireAdmin_(u);const userId=String(b.userId||''),password=String(b.password||'');if(password.length<10)throw new Error('Password must contain at least 10 characters.');const sh=db_().getSheetByName('USERS'),rec=findBy_(sh,'userId',userId);if(!rec)throw new Error('Employee account not found.');rec.salt=crypto.randomUUID();rec.passwordHash=await passwordHash_(password,rec.salt);rec.updatedAt=now_();upsert_(sh,'userId',userId,rec);revokeUserSessions_(userId);audit_(u,'RESET_PASSWORD','USER',userId,'Administrator reset employee password');return {success:true}}

async function updateMyAccount_(u,b){
  if(await passwordHash_(String(b.currentPassword||''),u.salt)!==u.passwordHash)throw new Error('Current password is incorrect.');
  const username=String(b.username||'').trim().toLowerCase(),name=String(b.name||u.name).trim(),next=String(b.newPassword||'');
  if(!username||!name)throw new Error('Name and username are required.');
  const sh=db_().getSheetByName('USERS');if(sh.table.rows.some(x=>x.email===username&&x.userId!==u.userId))throw new Error('That username is already in use.');
  u.email=username;u.name=name;u.updatedAt=now_();if(next){if(next.length<10)throw new Error('New password must contain at least 10 characters.');u.salt=crypto.randomUUID();u.passwordHash=await passwordHash_(next,u.salt);revokeUserSessions_(u.userId)}sh.mark();return {success:true,username,name,passwordChanged:!!next};
}
function cleanupFinalStageFollowups_(){const finals=new Set(rows_('STATUSES').filter(x=>String(x.isFinal)==='true'||['converted','lost'].includes(x.statusId)).map(x=>x.statusId));const ids=new Set(rows_('LEADS').filter(x=>finals.has(x.status)).map(x=>x.leadId));const l=db_().getSheetByName('LEADS');l.table.rows.forEach(x=>{if(ids.has(x.leadId))x.nextFollowupAt=''});l.mark();const f=db_().getSheetByName('FOLLOWUPS');f.table.rows.forEach(x=>{if(ids.has(x.leadId)&&x.status==='Pending')x.status='Cancelled'});f.mark()}
function listLeads_(u,b){
  let all=rows_('LEADS').filter(x=>String(x.archived)!=='true'&&!x.deletedAt&&divisionEnabled_(x.division)); const division=b.division||'all';


if (
  division !== 'all' &&
  !['admin','manager'].includes(u.role)
) {
  ensureDivision_(u, division);
}
  
  
  if(division!=='all') all=all.filter(x=>x.division===division);
  if(u.role!=='admin'&&u.role!=='manager'){
    const p=parse_(u.permissionsJson,{}); const canAll=p.viewAllLeads===true;
    if(!canAll) all=all.filter(x=>x.assignedTo===u.userId || !x.assignedTo);
    if(!String(u.divisionAccess||'').split(',').includes('all')) all=all.filter(x=>String(u.divisionAccess||'').split(',').includes(x.division));
  }
  const q=String(b.q||'').toLowerCase(); if(q) all=all.filter(x=>[x.name,x.contact,x.email,x.leadId,x.interestedIn].join(' ').toLowerCase().includes(q));
  if(b.status&&b.status!=='all') all=all.filter(x=>x.status===b.status);
  if(b.assignedTo&&b.assignedTo!=='all') all=all.filter(x=>x.assignedTo===b.assignedTo);
  if(b.view==='mine') all=all.filter(x=>x.assignedTo===u.userId);
  if(b.view==='unassigned') all=all.filter(x=>!x.assignedTo);
  if(b.view==='due'||b.view==='overdue') all=all.filter(x=>x.nextFollowupAt&&!isFinalStage_(x.status)&&(b.view==='due'?sameDay_(x.nextFollowupAt):new Date(x.nextFollowupAt)<new Date()&&!sameDay_(x.nextFollowupAt)));
  if(b.view==='converted') all=all.filter(x=>x.status==='converted'); if(b.view==='lost') all=all.filter(x=>x.status==='lost');
  if(b.source&&b.source!=='all') all=all.filter(x=>String(x.source||'')===b.source);
  if(b.program&&b.program!=='all') all=all.filter(x=>String(x.interestedIn||'')===b.program);
  if(b.priority&&b.priority!=='all') all=all.filter(x=>String(x.priority||'')===b.priority);
  if(b.lostReason&&b.lostReason!=='all') all=all.filter(x=>String(x.lostReason||'')===b.lostReason);
  if(b.followup==='scheduled') all=all.filter(x=>!!x.nextFollowupAt&&!isFinalStage_(x.status));
  if(b.followup==='none') all=all.filter(x=>!x.nextFollowupAt&&!isFinalStage_(x.status));
  if(b.followup==='overdue') all=all.filter(x=>x.nextFollowupAt&&new Date(x.nextFollowupAt)<new Date()&&!isFinalStage_(x.status));
  if(b.fromDate) all=all.filter(x=>String(x.createdAt||'').slice(0,10)>=b.fromDate);
  if(b.toDate) all=all.filter(x=>String(x.createdAt||'').slice(0,10)<=b.toDate);
  const scoring=getScoringConfig_(); all=all.map(x=>{const sc=scoreLead_(x,scoring);return {...x,leadScore:sc.score,scoreBand:sc.band,scoreReasons:sc.reasons};});
  if(b.scoreBand&&b.scoreBand!=='all') all=all.filter(x=>String(x.scoreBand||'Not scored')===b.scoreBand);
  return all.sort((a,b)=>new Date(b.updatedAt||0)-new Date(a.updatedAt||0));
}
function deleteLead_(u,b){requirePermission_(u,'deleteLeads');const lead=getLead_(b.leadId);ensureLeadAccess_(u,lead,true);lead.archived=true;lead.updatedAt=now_();lead.updatedBy=u.userId;upsert_(db_().getSheetByName('LEADS'),'leadId',lead.leadId,lead);audit_(u,'ARCHIVE_LEAD','LEAD',lead.leadId,'Lead archived by user');return {success:true}}



function moveLeadToDeleted_(u,b){
  requirePermission_(u,'deleteLeads');

  const lead=getLead_(b.leadId);
  ensureLeadAccess_(u,lead,true);

  if(lead.deletedAt){
    throw new Error('Lead is already in Deleted Leads.');
  }

  const t=now_();
  lead.deletedAt=t;
  lead.deletedBy=u.userId;
  lead.updatedAt=t;
  lead.updatedBy=u.userId;

  const leadIndex=STORE.tables.LEADS.rows.findIndex(x=>x.leadId===lead.leadId);
if(leadIndex!==-1)STORE.tables.LEADS.dirtyRows.add(leadIndex);

  audit_(u,'DELETE_LEAD','LEAD',lead.leadId,'Lead moved to Deleted Leads');

  return {success:true};
}


function markLeadDirty_(lead){
  const table=STORE.tables.LEADS;
  const index=table.rows.findIndex(x=>x.leadId===lead.leadId);

  if(index!==-1){
    table.dirtyRows.add(index);
  }
}



function moveLeadsToDeleted_(u,b){
  requirePermission_(u,'deleteLeads');

  const ids=[...new Set((b.leadIds||[]).filter(Boolean))];

  if(!ids.length)throw new Error('Select at least one lead.');

  const leads=ids.map(id=>getLead_(id));

  
  leads.forEach(lead=>{
    ensureLeadAccess_(u,lead,true);

    if(lead.deletedAt){
      throw new Error('One or more selected leads are already deleted.');
    }
  });

  const t=now_();

  leads.forEach(lead=>{
    lead.deletedAt=t;
    lead.deletedBy=u.userId;
    lead.updatedAt=t;
    lead.updatedBy=u.userId;

    markLeadDirty_(lead);

    audit_(u,'DELETE_LEAD','LEAD',lead.leadId,'Lead moved to Deleted Leads');
  });

  return {success:true,count:leads.length};
}


async function listDeletedLeads_(u){
  requireAdmin_(u);

  const result=await STORE.DB.prepare(
    "SELECT data_json FROM crm_records WHERE table_name='LEADS'"
  ).all();

  return (result.results||[])
    .map(r=>JSON.parse(r.data_json))
    .filter(l=>!!l.deletedAt)
    .sort((a,b)=>new Date(b.deletedAt)-new Date(a.deletedAt));
}


function restoreDeletedLead_(u,b){
  requireAdmin_(u);

  const lead=getLead_(b.leadId);

  if(!lead.deletedAt){
    throw new Error('Lead is not in Deleted Leads.');
  }

  lead.deletedAt='';
  lead.deletedBy='';
  lead.updatedAt=now_();
  lead.updatedBy=u.userId;

  markLeadDirty_(lead);

  audit_(u,'RESTORE_LEAD','LEAD',lead.leadId,'Lead restored from Deleted Leads');

  return {success:true};
}


function restoreDeletedLeads_(u,b){
  requireAdmin_(u);

  const ids=[...new Set((b.leadIds||[]).filter(Boolean))];

  if(!ids.length){
    throw new Error('Select at least one lead.');
  }

  const leads=ids.map(id=>getLead_(id));

  leads.forEach(lead=>{
    if(!lead.deletedAt){
      throw new Error('One or more leads are not deleted.');
    }
  });

  leads.forEach(lead=>{
    lead.deletedAt='';
    lead.deletedBy='';
    lead.updatedAt=now_();
    lead.updatedBy=u.userId;

    markLeadDirty_(lead);

    audit_(u,'RESTORE_LEAD','LEAD',lead.leadId,'Lead restored from Deleted Leads');
  });

  return {success:true,count:leads.length};
}


function permanentlyDeleteLead_(u,b){
  requireAdmin_(u);

  const lead=getLead_(b.leadId);

  if(!lead.deletedAt){
    throw new Error('Only deleted leads can be permanently deleted.');
  }

  return {
    success:true,
    leadId:lead.leadId
  };
}


function permanentlyDeleteLeads_(u,b){
  requireAdmin_(u);

  const ids=[...new Set((b.leadIds||[]).filter(Boolean))];

  if(!ids.length){
    throw new Error('Select at least one lead.');
  }

  const leads=ids.map(id=>getLead_(id));

  leads.forEach(lead=>{
    if(!lead.deletedAt){
      throw new Error('Only deleted leads can be permanently deleted.');
    }
  });

  return {
    success:true,
    leadIds:leads.map(lead=>lead.leadId)
  };
}

function permanentlyDeleteLead_(u,b){
  requireAdmin_(u);

  const lead=getLead_(b.leadId);

  if(!lead.deletedAt){
    throw new Error('Only deleted leads can be permanently deleted.');
  }

  return {
    success:true,
    leadId:lead.leadId
  };
}

function permanentlyDeleteLeads_(u,b){
  requireAdmin_(u);

  const ids=[...new Set((b.leadIds||[]).filter(Boolean))];

  if(!ids.length)throw new Error('Select at least one lead.');

  const leads=ids.map(id=>getLead_(id));

  leads.forEach(lead=>{
    if(!lead.deletedAt){
      throw new Error('Only deleted leads can be permanently deleted.');
    }
  });

  return {
    success:true,
    leadIds:leads.map(lead=>lead.leadId)
  };
}




async function saveLead_(u,l){
  const sh=db_().getSheetByName('LEADS'), isNew=!l.leadId;
  requirePermission_(u,isNew?'addLeads':'editLeads');
  const required=requiredFields_(l.division); required.forEach(k=>{if(!String(l[k]||'').trim())throw new Error((fieldLabel_(k)+' is required.'));});
  if(!['service','academic'].includes(l.division)) throw new Error('Select a valid division.');
  ensureDivision_(u,l.division);
  const dup=duplicate_(l.contact,l.email,l.leadId); if(dup) throw new Error('Possible duplicate lead found: '+dup.name+' ('+dup.leadId+'). Review the existing record first.');
  const t=now_(), id=l.leadId||id_('LED');
  const old=isNew?null:findBy_(sh,'leadId',id); if(!isNew&&!old) throw new Error('Lead not found.'); if(old) ensureLeadAccess_(u,old,true);
  const record={...old,...l,leadId:id,createdAt:old?old.createdAt:t,createdBy:old?old.createdBy:u.userId,updatedAt:t,updatedBy:u.userId,assignedTo:l.assignedTo|| (old?old.assignedTo:''),status:l.status|| (old?old.status:'new'),priority:l.priority||'Medium',archived:false};
  if(record.assignedTo && !userExists_(record.assignedTo)) throw new Error('Assigned employee does not exist or is inactive.');
  if(record.assignedTo){const assignee=findBy_(db_().getSheetByName('USERS'),'userId',record.assignedTo);const access=String(assignee?.divisionAccess||'').split(',');if(!access.includes('all')&&!access.includes(record.division))throw new Error('The selected employee does not have access to this division.');}
  if(!['admin','manager'].includes(u.role) && record.assignedTo && record.assignedTo!==u.userId) throw new Error('Only a manager or admin can assign a lead to another employee.');
  upsert_(sh,'leadId',id,record); audit_(u,isNew?'CREATE_LEAD':'UPDATE_LEAD','LEAD',id,'Lead details saved');



  
  if(isNew) addActivityRecord_(id,'created','Lead created',u,'','');
  if(isNew && record.remarks) addActivityRecord_(id,'other','Initial note: '+record.remarks,u,'','');
  if(record.nextFollowupAt && (!old || old.nextFollowupAt!==record.nextFollowupAt)){if(old){const fs=db_().getSheetByName('FOLLOWUPS');rows_('FOLLOWUPS').filter(x=>x.leadId===id&&x.status==='Pending').forEach(x=>{const rr=findRow_(fs,'followupId',x.followupId);if(rr)fs.getRange(rr,6).setValue('Rescheduled');});}append_(db_().getSheetByName('FOLLOWUPS'),{followupId:id_('FUP'),leadId:id,dueAt:record.nextFollowupAt,type:'Call',note:'Initial follow-up',status:'Pending',createdBy:u.userId,createdAt:t,completedAt:'',completedBy:''});}
  return record;
}
function addActivity_(u,b){const lead=getLead_(b.leadId);ensureLeadAccess_(u,lead,true);const remark=String(b.remark||'').trim();if(!remark)throw new Error('Please enter a remark.');const type=b.type||'call',recent=rows_('ACTIVITIES').find(x=>x.leadId===lead.leadId&&x.createdBy===u.userId&&x.type===type&&x.remark===remark&&(Date.now()-new Date(x.createdAt).getTime())<120000);if(recent)return activitiesFor_(lead.leadId);addActivityRecord_(lead.leadId,type,remark,u,'','');const sh=db_().getSheetByName('LEADS');lead.lastActivityAt=now_();lead.updatedAt=now_();lead.updatedBy=u.userId;upsert_(sh,'leadId',lead.leadId,lead);return activitiesFor_(lead.leadId);}
function updateStage_(u,b){
  const lead=getLead_(b.leadId);ensureLeadAccess_(u,lead,true);const status=String(b.status||'');
  if(!rows_('STATUSES').some(x=>x.statusId===status&&String(x.active)==='true'))throw new Error('Invalid lead stage.');
  const from=lead.status;if(from===status)return lead;
  if(status==='lost'&&!b.lostReason)throw new Error('Select a lost reason.');
  lead.status=status;lead.updatedAt=now_();lead.updatedBy=u.userId;
  if(status==='lost')lead.lostReason=b.lostReason;
  if(status==='converted')lead.paymentStatus=lead.paymentStatus||'Unpaid';
  if(isFinalStage_(status)){
    lead.nextFollowupAt='';
    const fs=db_().getSheetByName('FOLLOWUPS'), last=fs.getLastRow();if(last>1){const h=fs.getRange(1,1,1,fs.getLastColumn()).getValues()[0],li=h.indexOf('leadId')+1,si=h.indexOf('status')+1,ids=fs.getRange(2,li,last-1,1).getValues(),statuses=fs.getRange(2,si,last-1,1).getValues();let changed=false;for(let i=0;i<ids.length;i++)if(ids[i][0]===lead.leadId&&statuses[i][0]==='Pending'){statuses[i][0]='Cancelled';changed=true;}if(changed)fs.getRange(2,si,last-1,1).setValues(statuses);}invalidateCache_('FOLLOWUPS');
  }
  upsert_(db_().getSheetByName('LEADS'),'leadId',lead.leadId,lead);
  const t=now_(), act={activityId:id_('ACT'),leadId:lead.leadId,type:'stage',remark:'Stage changed'+(b.note?': '+b.note:''),createdAt:t,createdBy:u.userId,createdByName:u.name,fromStatus:from,toStatus:status};
  appendMany_(db_().getSheetByName('ACTIVITIES'),[act]);appendMany_(db_().getSheetByName('AUDIT_LOGS'),[{auditId:id_('AUD'),userId:u.userId,action:'STAGE_CHANGE',entityType:'LEAD',entityId:lead.leadId,details:from+' -> '+status,createdAt:t}]);
  return {...lead,...scoreLead_(lead,getScoringConfig_())};
}
function saveFollowup_(u,b){const lead=getLead_(b.leadId);ensureLeadAccess_(u,lead,true);if(isFinalStage_(lead.status))throw new Error('This lead is in a final stage and cannot have a new follow-up.');if(!b.dueAt)throw new Error('Choose a follow-up date and time.');const type=b.type||'Call',note=b.note||'',recent=rows_('FOLLOWUPS').find(x=>x.leadId===lead.leadId&&x.createdBy===u.userId&&x.dueAt===b.dueAt&&x.type===type&&x.note===note&&(Date.now()-new Date(x.createdAt).getTime())<120000);if(recent)return recent;const f={followupId:id_('FUP'),leadId:lead.leadId,dueAt:b.dueAt,type,note,status:'Pending',createdBy:u.userId,createdAt:now_(),completedAt:'',completedBy:''};append_(db_().getSheetByName('FOLLOWUPS'),f);lead.nextFollowupAt=b.dueAt;lead.updatedAt=now_();upsert_(db_().getSheetByName('LEADS'),'leadId',lead.leadId,lead);addActivityRecord_(lead.leadId,'followup_scheduled','Follow-up scheduled: '+f.type+(f.note?' — '+f.note:''),u,'','');return f;}
function completeFollowup_(u,b){const sh=db_().getSheetByName('FOLLOWUPS'),f=findBy_(sh,'followupId',b.followupId);if(!f)throw new Error('Follow-up not found.');if(f.status==='Completed')return true;const lead=getLead_(f.leadId);ensureLeadAccess_(u,lead,true);const r=findRow_(sh,'followupId',b.followupId);sh.getRange(r,6).setValue('Completed');sh.getRange(r,9).setValue(now_());sh.getRange(r,10).setValue(u.userId);invalidateCache_('FOLLOWUPS');addActivityRecord_(lead.leadId,'followup_completed','Follow-up completed'+(b.outcome?': '+b.outcome:''),u,'','');const pending=rows_('FOLLOWUPS').filter(x=>x.leadId===lead.leadId&&x.status==='Pending').sort((a,b)=>new Date(a.dueAt)-new Date(b.dueAt));lead.nextFollowupAt=pending.length?pending[0].dueAt:'';upsert_(db_().getSheetByName('LEADS'),'leadId',lead.leadId,lead);return true;}
function takeover_(u,b){const lead=getLead_(b.leadId);const p=parse_(u.permissionsJson,{});if(u.role!=='admin'&&u.role!=='manager'&&p.takeover!==true)throw new Error('You do not have permission to take over leads.');ensureDivision_(u,lead.division);const old=lead.assignedTo||'';lead.assignedTo=u.userId;lead.updatedAt=now_();lead.updatedBy=u.userId;upsert_(db_().getSheetByName('LEADS'),'leadId',lead.leadId,lead);append_(db_().getSheetByName('ASSIGNMENT_HISTORY'),{assignmentId:id_('ASN'),leadId:lead.leadId,fromUserId:old,toUserId:u.userId,changedBy:u.userId,reason:b.reason||'Employee takeover',createdAt:now_()});addActivityRecord_(lead.leadId,'assignment','Lead taken over by '+u.name,u,'','');return lead;}
function bulkAssign_(u,b){requirePermission_(u,'assignLeads');const ids=b.leadIds||[],to=b.userId||'';if(!ids.length||!userExists_(to))throw new Error('Select leads and an active employee.');let n=0;ids.forEach(id=>{const l=getLead_(id);ensureDivision_(u,l.division);const target=findBy_(db_().getSheetByName('USERS'),'userId',to);if(target){const access=String(target.divisionAccess||'').split(',');if(!access.includes('all')&&!access.includes(l.division))throw new Error('The selected employee does not have access to this division.')}const old=l.assignedTo||'';l.assignedTo=to;l.updatedAt=now_();l.updatedBy=u.userId;upsert_(db_().getSheetByName('LEADS'),'leadId',id,l);append_(db_().getSheetByName('ASSIGNMENT_HISTORY'),{assignmentId:id_('ASN'),leadId:id,fromUserId:old,toUserId:to,changedBy:u.userId,reason:b.reason||'Bulk assignment',createdAt:now_()});n++;});audit_(u,'BULK_ASSIGN','LEAD',ids.join(','),'Assigned '+n+' leads');return {assigned:n};}
function previewImport_(u,b){
  requirePermission_(u,'importLeads');
  const arr=b.leads||[];if(!arr.length)throw new Error('No rows to preview.');if(arr.length>500)throw new Error('Import is limited to 500 rows per batch.');
  const division=b.division;if(!['service','academic'].includes(division))throw new Error('Select a division.');ensureDivision_(u,division);
  const existing=rows_('LEADS'),contacts=new Set(),emails=new Set();existing.forEach(x=>{const c=norm_(x.contact),e=String(x.email||'').trim().toLowerCase();if(c)contacts.add(c);if(e)emails.add(e)});
  let valid=0,duplicates=0,invalid=0;const rows=arr.map((raw,i)=>{const name=String(raw.name||'').trim(),c=norm_(raw.contact),e=String(raw.email||'').trim().toLowerCase();let issue='';if(!name&&!c&&!e)issue='Needs at least a name, phone number or email.';else if((c&&contacts.has(c))||(e&&emails.has(e)))issue='Duplicate phone number or email already in CRM or this file.';if(issue){if(issue.startsWith('Duplicate'))duplicates++;else invalid++;}else{valid++;if(c)contacts.add(c);if(e)emails.add(e);}return {row:i+2,valid:!issue,issue};});
  return {total:arr.length,valid,duplicates,invalid,rows};
}
function importLeads_(u,b){
  requirePermission_(u,'importLeads');
  const arr=b.leads||[];if(!arr.length)throw new Error('No rows to import.');if(arr.length>500)throw new Error('Import is limited to 500 rows per batch.');
  const division=b.division;if(!['service','academic'].includes(division))throw new Error('Select a division.');ensureDivision_(u,division);
  const existing=rows_('LEADS'), contacts=new Set(),emails=new Set();
  existing.forEach(x=>{const c=norm_(x.contact),e=String(x.email||'').trim().toLowerCase();if(c)contacts.add(c);if(e)emails.add(e)});
  const t=now_(), leads=[],activities=[];let duplicates=0,invalid=0;const issues=[];
  arr.forEach((raw,i)=>{
    const l={...raw};
    l.name=String(l.name||'').trim();l.contact=String(l.contact||'').trim();l.email=String(l.email||'').trim().toLowerCase();
    l.interestedIn=String(l.interestedIn||'').trim();l.source=String(l.source||'').trim();l.priority=String(l.priority||'').trim();l.remarks=String(l.remarks||'').trim();
    if(!l.name&&!norm_(l.contact)&&!l.email){invalid++;issues.push({row:i+2,reason:'Enter at least a name, phone number or email.'});return;}
    const c=norm_(l.contact),e=l.email;
    if((c&&contacts.has(c))||(e&&emails.has(e))){duplicates++;issues.push({row:i+2,reason:'Duplicate phone number or email.'});return;}
    if(c)contacts.add(c);if(e)emails.add(e);
    const leadId=id_('LED');
    leads.push({...l,division,assignedTo:l.assignedTo||'',status:l.status||'new',priority:l.priority||'Medium',createdAt:t,createdBy:u.userId,updatedAt:t,updatedBy:u.userId,archived:false,leadId,nextFollowupAt:l.nextFollowupAt||''});
    activities.push({activityId:id_('ACT'),leadId,type:'created',remark:'Imported lead',createdAt:t,createdBy:u.userId,createdByName:u.name,fromStatus:'',toStatus:''});
    if(l.remarks)activities.push({activityId:id_('ACT'),leadId,type:'other',remark:'Import note: '+l.remarks,createdAt:t,createdBy:u.userId,createdByName:u.name,fromStatus:'',toStatus:''});
  });
  appendMany_(db_().getSheetByName('LEADS'),leads);appendMany_(db_().getSheetByName('ACTIVITIES'),activities);
  const result={total:arr.length,created:leads.length,duplicates,invalid,issues};
  append_(db_().getSheetByName('IMPORT_LOGS'),{importId:id_('IMP'),division,filename:b.filename||'upload.csv',...result,createdBy:u.userId,createdAt:t});
  audit_(u,'IMPORT_LEADS','IMPORT','',JSON.stringify({total:result.total,created:result.created,duplicates,invalid}));return result;
}
function exportLeads_(u,b){requirePermission_(u,'exportLeads');const leads=listLeads_(u,b).map(l=>{const x={...l};delete x.customJson;return x;});audit_(u,'EXPORT_LEADS','LEAD','',leads.length+' records exported');return leads;}


function setUserActive_(u,b){
  requireAdmin_(u);const userId=String(b.userId||''),active=b.active===true;if(!userId)throw new Error('Employee ID is required.');
  if(userId===u.userId&&!active)throw new Error('You cannot pause your own administrator account.');
  const sh=db_().getSheetByName('USERS'),rec=findBy_(sh,'userId',userId);if(!rec||rec.deletedAt)throw new Error('Employee account not found.');
  if(rec.role==='admin')throw new Error('System administrator accounts are protected and cannot be paused.');
  rec.active=active;rec.updatedAt=now_();upsert_(sh,'userId',userId,rec);
  if(!active)revokeUserSessions_(userId);
  audit_(u,active?'ACTIVATE_USER':'PAUSE_USER','USER',userId,active?'Account access restored':'Account access paused');return safeUser_(rec);
}
function deleteUser_(u,b){
  requireAdmin_(u);const userId=String(b.userId||'');if(!userId)throw new Error('Employee ID is required.');if(userId===u.userId)throw new Error('You cannot delete your own account.');
  const ush=db_().getSheetByName('USERS'),rec=findBy_(ush,'userId',userId);if(!rec||rec.deletedAt)throw new Error('Employee account not found.');if(rec.role==='admin')throw new Error('System administrator accounts are protected and cannot be deleted.');
  const replacement=String(b.reassignTo||'');if(replacement&&replacement===userId)throw new Error('Choose a different employee for reassignment.');
  let target=null;if(replacement){target=findBy_(ush,'userId',replacement);if(!target||target.deletedAt||target.role==='admin'||String(target.active)!=='true')throw new Error('The replacement employee must be an active employee or manager.');}
  const lsh=db_().getSheetByName('LEADS'),values=lsh.getDataRange().getValues(),h=values[0],ai=h.indexOf('assignedTo'),ui=h.indexOf('updatedAt'),ubi=h.indexOf('updatedBy'),di=h.indexOf('division'),idc=h.indexOf('leadId');
  let changed=0;const history=[];for(let i=1;i<values.length;i++){if(values[i][ai]===userId){const division=values[i][di];if(target){const access=String(target.divisionAccess||'').split(',');if(!access.includes('all')&&!access.includes(division))throw new Error('The replacement employee does not have access to '+divisionNameForBackend_(division)+'.');}const leadId=values[i][idc];values[i][ai]=replacement;values[i][ui]=now_();values[i][ubi]=u.userId;history.push({assignmentId:id_('ASN'),leadId,fromUserId:userId,toUserId:replacement,changedBy:u.userId,reason:'Employee account deleted',createdAt:now_()});changed++;}}
  if(changed){lsh.getRange(2,1,values.length-1,h.length).setValues(values.slice(1));invalidateCache_('LEADS');appendMany_(db_().getSheetByName('ASSIGNMENT_HISTORY'),history);}
  ensureColumn_(ush,'deletedAt');rec.active=false;rec.deletedAt=now_();rec.updatedAt=now_();upsert_(ush,'userId',userId,rec);revokeUserSessions_(userId);invalidateCache_('USERS');
  audit_(u,'DELETE_USER','USER',userId,'Employee account archived; '+changed+' leads reassigned '+(replacement?'to '+replacement:'to unassigned'));return {success:true,affectedLeads:changed};
}

function activitiesFor_(id){return rows_('ACTIVITIES').filter(x=>x.leadId===id).sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt));}
function addActivityRecord_(leadId,type,remark,u,from,to){append_(db_().getSheetByName('ACTIVITIES'),{activityId:id_('ACT'),leadId,type,remark,createdAt:now_(),createdBy:u.userId,createdByName:u.name,fromStatus:from||'',toStatus:to||''});}
function getLead_(id){const l=findBy_(db_().getSheetByName('LEADS'),'leadId',id);if(!l)throw new Error('Lead not found.');return l;}
function ensureLeadAccess_(u,l,edit){ensureDivision_(u,l.division);if(u.role==='admin'||u.role==='manager')return;const p=parse_(u.permissionsJson,{});if(l.assignedTo===u.userId||l.createdBy===u.userId||(!l.assignedTo&&p.editUnassigned===true))return;if(p.viewAllLeads===true&&(!edit||p.editLeads===true||p.deleteLeads===true))return;throw new Error('This lead is not assigned to you. Take it over or ask an admin to reassign it.');}
function ensureDivision_(u,d){if(!divisionEnabled_(d))throw new Error('This CRM division is currently disabled by the administrator.');if(u.role==='admin'||u.role==='manager')return;const a=String(u.divisionAccess||'').split(',');if(!a.includes(d)&&!a.includes('all'))throw new Error('You do not have access to this division.');}
function requireAdmin_(u){if(u.role!=='admin')throw new Error('Administrator permission required.');}
function requireManager_(u){if(!['admin','manager'].includes(u.role))throw new Error('Manager permission required.');}

function requiredFields_(division){const f=rows_('FIELD_CONFIG').filter(x=>(x.division==='both'||x.division===division)&&String(x.visible)!=='false'&&String(x.required)==='true');return f.map(x=>x.fieldKey);}
function fieldLabel_(key){const x=rows_('FIELD_CONFIG').find(f=>f.fieldKey===key);return x?x.label:key;}
function duplicate_(contact,email,exclude){const c=norm_(contact),e=String(email||'').trim().toLowerCase();return rows_('LEADS').find(x=>x.leadId!==exclude&&((c&&norm_(x.contact)===c)||(e&&String(x.email||'').toLowerCase()===e)))||null;}




function isFinalStage_(status){return ['converted','lost'].includes(status)||rows_('STATUSES').some(x=>x.statusId===status&&String(x.isFinal)==='true')}
function getSavedLeadViews_(){const row=findBy_(db_().getSheetByName('SETTINGS'),'key','sharedLeadViews');return row?parse_(row.value,[]):[]}
function saveLeadViews_(u,b){requireAdmin_(u);const arr=Array.isArray(b.views)?b.views:[];if(arr.length>30)throw new Error('You can save up to 30 shared lead views.');const allowed=['division','status','program','owner','source','priority','scoreBand','followup','lostReason','createdFrom','createdTo'];const clean=arr.map((v,i)=>{const name=String(v.name||'').trim();if(!name)throw new Error('Every shared view needs a name.');const filters={};allowed.forEach(k=>{const val=v.filters&&v.filters[k];if(val!==undefined&&val!==null&&String(val)!=='')filters[k]=String(val)});return {viewId:String(v.viewId||('VIEW-'+(Date.now()+i))),name:name.slice(0,60),filters}});upsert_(db_().getSheetByName('SETTINGS'),'key','sharedLeadViews',{key:'sharedLeadViews',value:JSON.stringify(clean),division:'both',updatedAt:now_(),updatedBy:u.userId});audit_(u,'SAVE_SHARED_VIEWS','SETTINGS','sharedLeadViews',clean.length+' shared views configured');return clean}
function saveSettings_(u,b){requireAdmin_(u);const settings=b.settings||{};Object.keys(settings).forEach(key=>upsert_(db_().getSheetByName('SETTINGS'),'key',key,{key,value:JSON.stringify(settings[key]),division:'both',updatedAt:now_(),updatedBy:u.userId}));audit_(u,'SAVE_SETTINGS','SETTINGS','',Object.keys(settings).join(','));return true}
function saveFieldConfig_(u,b){requireAdmin_(u);const x=b.field||{};if(!x.fieldKey)throw new Error('Field key is required.');const sh=db_().getSheetByName('FIELD_CONFIG'),old=findBy_(sh,'fieldKey',x.fieldKey)||{};const rec={...old,...x};upsert_(sh,'fieldKey',rec.fieldKey,rec);audit_(u,'FIELD_CONFIG','FIELD',rec.fieldKey,'Field configuration updated');return rec}
function saveCustomField_(u,b){requireAdmin_(u);const x=b.field||{};if(!x.fieldId||!x.label)throw new Error('Field ID and label are required.');const sh=db_().getSheetByName('CUSTOM_FIELDS'),old=findBy_(sh,'fieldId',x.fieldId)||{};const rec={...old,...x,active:x.active!==false};upsert_(sh,'fieldId',rec.fieldId,rec);audit_(u,'CUSTOM_FIELD','FIELD',rec.fieldId,'Custom field saved');return rec}
function saveReference_(u,b){requireAdmin_(u);const sheetName=b.sheetName,allowed=['STATUSES','SOURCES','LOST_REASONS'];if(!allowed.includes(sheetName))throw new Error('Invalid reference list.');const x=b.item||{},key=sheetName==='STATUSES'?'statusId':sheetName==='SOURCES'?'sourceId':'reasonId';if(!x[key]||!x.name)throw new Error('ID and name are required.');const sh=db_().getSheetByName(sheetName),old=findBy_(sh,key,x[key])||{};const rec={...old,...x,active:x.active!==false};upsert_(sh,key,rec[key],rec);audit_(u,'REFERENCE_UPDATE',sheetName,rec[key],'Reference item saved');return rec}
function getScoringConfig_(){const row=findBy_(db_().getSheetByName('SETTINGS'),'key','leadScoring');return row?parse_(row.value,defaultScoring_()):defaultScoring_()}
function defaultScoring_(){return {enabled:true,weights:{contact:15,email:10,interest:15,source:10,highPriority:15,mediumPriority:8,followup:15,recentActivity:10,lowPriority:-5},bands:{hot:70,warm:40}}}
function scoreLead_(l,cfg){cfg=cfg||defaultScoring_();if(cfg.enabled===false)return {score:null,band:'Not scored',reasons:[],leadScore:null,scoreBand:'Not scored',scoreReasons:[]};const w=cfg.weights||defaultScoring_().weights;let score=0,reasons=[];const add=(key,reason,yes)=>{const n=Number(w[key]||0);if(yes&&n){score+=n;reasons.push((n>0?'+':'')+n+' '+reason)}};add('contact','Phone number',!!norm_(l.contact));add('email','Email provided',!!String(l.email||'').trim());add('interest','Clear interest recorded',!!String(l.interestedIn||'').trim());add('source','Lead source known',!!String(l.source||'').trim());add('highPriority','High priority',String(l.priority).toLowerCase()==='high');add('mediumPriority','Medium priority',String(l.priority).toLowerCase()==='medium');add('lowPriority','Low priority',String(l.priority).toLowerCase()==='low');add('followup','Follow-up scheduled',!!l.nextFollowupAt&&!['converted','lost'].includes(l.status));const age=l.lastActivityAt?((Date.now()-new Date(l.lastActivityAt).getTime())/86400000):((Date.now()-new Date(l.createdAt).getTime())/86400000);add('recentActivity','Recent activity (within 7 days)',age<=7);score=Math.max(0,Math.min(100,Math.round(score)));const bands=cfg.bands||{hot:70,warm:40},band=score>=Number(bands.hot||70)?'Hot':score>=Number(bands.warm||40)?'Warm':'Low';return {score,band,reasons,leadScore:score,scoreBand:band,scoreReasons:reasons}}

function rows_(name){return (STORE.tables[name]?.rows||[]).map(x=>({...x}))}
function append_(sh,o){const row={};sh.table.headers.forEach(k=>row[k]=o[k]===undefined?'':o[k]);const index=sh.table.rows.push(row)-1;sh.markRow(index)}
function upsert_(sh,key,val,o){const i=sh.table.rows.findIndex(x=>String(x[key])===String(val));const row={...(i>=0?sh.table.rows[i]:{})};sh.table.headers.forEach(k=>row[k]=o[k]===undefined?'':o[k]);if(i>=0)sh.table.rows[i]=row;else sh.table.rows.push(row);sh.markRow(i>=0?i:sh.table.rows.length-1)}
function findBy_(sh,key,val){const x=sh.table.rows.find(r=>String(r[key])===String(val));return x?{...x}:null}
function findRow_(sh,key,val){const i=sh.table.rows.findIndex(r=>String(r[key])===String(val));return i<0?0:i+2}
function appendMany_(sh,items){(items||[]).forEach(x=>append_(sh,x))}
function invalidateCache_(){}
function id_(p){return p+'-'+crypto.randomUUID().replace(/-/g,'').slice(0,12).toUpperCase()}
function now_(){return new Date().toISOString()}
function norm_(v){return String(v||'').replace(/\D/g,'')}
function parse_(s,d){try{return typeof s==='object'?s:JSON.parse(s||'{}')}catch{return d}}
function audit_(u,action,type,id,details){append_(db_().getSheetByName('AUDIT_LOGS'),{auditId:id_('AUD'),userId:u.userId,action,entityType:type,entityId:id,details,createdAt:now_()})}
function userExists_(id){const u=findBy_(db_().getSheetByName('USERS'),'userId',id);return !!u&&!u.deletedAt&&String(u.active)!=='false'}
function sameDay_(v){return new Date(v).toDateString()===new Date().toDateString()}
function divisionNameForBackend_(d){return d==='academic'?'Academy':'Service'}
function ensureColumn_(sh,name){if(!sh.table.headers.includes(name)){sh.table.headers.push(name);sh.mark()}return sh.table.headers.indexOf(name)+1}
function revokeUserSessions_(userId){const sh=db_().getSheetByName('SESSIONS');sh.table.rows.forEach(x=>{if(x.userId===userId)x.active=false});sh.mark()}
function hash_legacy_unused_(){}
function divisionEnabled_(d){const row=rows_('SETTINGS').find(x=>x.key===(d==='academic'?'divisionAcademicEnabled':'divisionServiceEnabled'));return !row||parse_(row.value,true)!==false}
function requirePermission_(u,key){if(u.role==='admin'||u.role==='manager')return;const p=parse_(u.permissionsJson,{});if(p[key]!==true)throw new Error('Your account does not have permission to '+key.replace(/([A-Z])/g,' $1').toLowerCase()+'.')}

function settingValue_(key,fallback){const row=rows_('SETTINGS').find(x=>x.key===key);return row?parse_(row.value,fallback):fallback}
async function createBackup_(env,u){if(!env.BACKUPS)throw new Error('R2 binding BACKUPS is not configured yet. Create the R2 bucket and bind it to Pages first.');const stamp=new Date().toISOString().replace(/[:.]/g,'-');const tables={};for(const name of Object.keys(CRM.SHEETS))tables[name]=rows_(name);const payload={product:'Navi Infosys CRM',version:CRM.VERSION,createdAt:now_(),tables};const key=`manual/${stamp}.json`;await env.BACKUPS.put(key,JSON.stringify(payload),{httpMetadata:{contentType:'application/json'}});audit_(u,'CREATE_BACKUP','BACKUP',key,'Manual D1 backup to R2');return {success:true,key,createdAt:payload.createdAt}}
