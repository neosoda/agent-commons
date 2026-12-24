/** Specifications tab. Shares the Skill Hub helpers (node, rawNode, request, modal) and design tokens. */
export const SDD_CSS = String.raw`
.sdd-head{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;justify-content:space-between}
.sdd-progress{display:flex;align-items:center;gap:12px;font-size:13px;flex:1;min-width:220px}
.sdd-progress progress{flex:1;max-width:320px;height:10px;accent-color:var(--g)}
:root[data-theme="dark"] .sdd-progress progress{accent-color:var(--y)}
.sdd-layout{display:grid;grid-template-columns:minmax(220px,280px) minmax(0,1fr);gap:24px;align-items:start}
.sdd-specs{list-style:none;margin:0 0 18px;padding:0;display:grid;gap:2px}
.sdd-specs button{width:100%;text-align:left;border:0;background:transparent;border-radius:12px;padding:10px 12px;min-height:44px;overflow-wrap:anywhere}
.sdd-specs button:hover{background:var(--surface-muted)}
.sdd-specs button[aria-current="true"]{background:var(--surface-solid);font-weight:600}
.sdd-specs small{display:block;color:var(--muted);font-weight:400;font-size:12.5px}
.sdd-form{display:grid;gap:12px}
.sdd-form label{display:grid;gap:5px;color:var(--muted);font-size:12.5px;font-weight:600}
.sdd-form .field{width:100%}
.sdd-form textarea.field{min-height:64px;resize:vertical}
.sdd-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.sdd-editor.field{width:100%;min-height:440px;resize:vertical;font:13px/1.6 var(--font-mono);tab-size:2}
.sdd-modes{border:0;margin:0 0 16px;padding:0;display:grid;gap:4px}
.sdd-modes legend{font-size:13px;font-weight:600;padding:0 0 6px}
.sdd-modes .check{align-items:flex-start;padding:8px 4px}
.sdd-modes .check input{margin-top:3px}
.sdd-modes small{display:block;color:var(--muted);font-size:12.5px}
.sdd-task-side{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.sdd-task-side .field{min-height:36px;padding:6px 12px}
.sdd-block{flex-basis:100%;display:flex;gap:8px;flex-wrap:wrap}
.sdd-block .field{flex:1;min-width:180px}
.sdd-more{margin-top:18px}
#sdd-add-box{margin-top:0}
#sdd-add-box .filter-row,.sdd-head .filter-row{margin-bottom:0}
.sdd-tags{display:flex;flex-wrap:wrap;gap:6px}
.sdd-more>summary{cursor:pointer;font-size:13.5px;font-weight:600;padding:8px 0;width:max-content;max-width:100%}
.sdd-more[open]>summary{margin-bottom:10px}
.sdd-finding{border-bottom:1px solid var(--line);padding:10px 0;display:flex;gap:12px;align-items:baseline;font-size:13.5px}
.sdd-finding .tag{flex:none}
#page-sdd [hidden]{display:none!important}
@media(max-width:1000px){.sdd-layout{grid-template-columns:1fr}}
@media(max-width:560px){.sdd-columns{grid-template-columns:1fr}.sdd-editor.field{min-height:320px}}
`;

export const SDD_PAGE = String.raw`<section class="page" id="page-sdd">
<div class="eyebrow">OPTIONAL · LOCAL FILES</div><h1>Specifications</h1>
<p class="dim">Turn a need into specifications, tasks and evidence kept inside your project. Useful for features and larger changes; a simple fix rarely needs it.</p>
<div class="panel"><div class="filter-row"><select class="field search" id="sdd-project" aria-label="Project"></select><button type="button" class="btn small ghost" id="sdd-forget">Remove from list</button></div>
<details class="sdd-more" id="sdd-add-box" open><summary>Add a project</summary><form class="filter-row" id="sdd-add"><input class="field search" id="sdd-path" aria-label="Project folder" placeholder="Absolute project folder" autocomplete="off" required><button class="btn" type="submit">Add project</button></form></details></div>
<div id="sdd-body" aria-live="polite"></div>
</section>`;

export const SDD_JS = String.raw`
(function specifications(){
Object.assign(FR,{
 'Specifications':'Spécifications','OPTIONAL · LOCAL FILES':'OPTIONNEL · FICHIERS LOCAUX',
 'Turn a need into specifications, tasks and evidence kept inside your project. Useful for features and larger changes; a simple fix rarely needs it.':'Transformez un besoin en spécifications, tâches et preuves conservées dans votre projet. Utile pour une fonctionnalité ou un changement important ; un simple correctif en a rarement besoin.',
 'Project':'Projet','Project folder':'Dossier du projet','Absolute project folder':'Chemin absolu du projet','Add project':'Ajouter le projet','Add a project':'Ajouter un projet','Remove from list':'Retirer de la liste',
 'No project yet. Add its folder to start.':'Aucun projet pour le moment. Ajoutez son dossier pour commencer.','This project folder is unavailable. Reconnect its drive or remove it from the list.':'Ce dossier est indisponible. Reconnectez son lecteur ou retirez-le de la liste.',
 'Project added':'Projet ajouté','Project removed from the list':'Projet retiré de la liste','Choose the level of detail':'Choisissez le niveau de formalisation',
 'Quick':'Rapide','Standard':'Standard','Full':'Complet','quick':'rapide','standard':'standard','full':'complet',
 'Isolated fix: tasks and tests.':'Correctif isolé : tâches et tests.','Feature: requirements, technical approach, tasks and tests.':'Fonctionnalité : exigences, approche technique, tâches et tests.','New product or redesign: the seven documents.':'Nouveau produit ou refonte : les sept documents.',
 'Initialize':'Initialiser','Initialize SDD in this project':'Initialiser SDD dans ce projet','Creates .agent-commons/sdd/ in the project. Existing files are not changed.':'Crée .agent-commons/sdd/ dans le projet. Les fichiers existants ne sont pas modifiés.','Project initialized':'Projet initialisé',
 'Import this Sentinel SDD project':'Importer ce projet Sentinel SDD','Migrate':'Migrer','Confirm migration':'Confirmer la migration','Migration completed':'Migration terminée',
 'A verified backup is created first. The former folder and specs/ are not modified.':'Une sauvegarde vérifiée est d’abord créée. L’ancien dossier et specs/ ne sont pas modifiés.',
 'Tasks':'Tâches','Audit and evidence':'Audit et preuves','Brief and handoff':'Brief et passation','Specification sections':'Rubriques de spécification',
 'No specification yet. Create the first one below.':'Aucune spécification. Créez la première ci-dessous.','New specification':'Nouvelle spécification','Identifier':'Identifiant','Level of detail':'Niveau de formalisation','Create':'Créer',
 'Specification created':'Spécification créée','Select a specification to read or edit its documents.':'Sélectionnez une spécification pour lire ou modifier ses documents.','Documents':'Documents','Document content':'Contenu du document','Save':'Enregistrer','Reload':'Recharger','Document saved':'Document enregistré','Unsaved changes':'Modifications non enregistrées','Saved version':'Version enregistrée',
 'Discard the unsaved changes?':'Abandonner les modifications non enregistrées ?','Some documents are missing.':'Des documents sont manquants.',
 'All statuses':'Tous les statuts','All specifications':'Toutes les spécifications','Filter by status':'Filtrer par statut','Filter by specification':'Filtrer par spécification','No task matches.':'Aucune tâche correspondante.',
 'Planned':'Prévue','In progress':'En cours','Blocked':'Bloquée','Done':'Terminée','Blocking reason':'Raison du blocage','Confirm':'Confirmer','Task updated':'Tâche mise à jour',
 'verified':'vérifiée','no evidence':'sans preuve','Check':'Contrôler','Brief':'Brief','Add a task':'Ajouter une tâche','Specification':'Spécification','Title':'Titre','Priority':'Priorité','Requirements, one per line':'Exigences, une par ligne','Acceptance criteria, one per line':'Critères d’acceptation, un par ligne','Expected checks, one per line':'Contrôles attendus, un par ligne','Affected modules, one per line':'Modules concernés, un par ligne','Depends on, one task per line':'Dépend de, une tâche par ligne','Task added':'Tâche ajoutée','Create a specification before adding tasks.':'Créez une spécification avant d’ajouter des tâches.',
 'critical':'critique','high':'haute','medium':'moyenne','low':'basse',
 'Traceability audit':'Audit de traçabilité','Checks documents, links and evidence. Nothing is executed.':'Contrôle les documents, les liens et les preuves. Rien n’est exécuté.','Run audit':'Lancer l’audit','Audit completed':'Audit terminé','Not run yet.':'Pas encore lancé.','No finding.':'Aucun constat.','error':'erreur','warning':'alerte','info':'info',
 'Closure':'Clôture','ready for approval':'prête à approuver','open':'ouverte','Evidence':'Preuves','Run project checks':'Lancer les contrôles du projet','No evidence recorded yet.':'Aucune preuve enregistrée.','passed':'réussi','failed':'échoué','skipped':'ignoré','timed_out':'délai dépassé','unverifiable':'non vérifiable ici','legacy':'historique','invalid':'altérée','blocked':'bloqué',
 'Execute project scripts':'Exécuter les scripts du projet','Run checks':'Exécuter','No supported package.json script was found.':'Aucun script package.json compatible n’a été trouvé.','Checks finished and recorded':'Contrôles terminés et enregistrés','A check changed project files, so this evidence is already outdated.':'Un contrôle a modifié des fichiers du projet : cette preuve est déjà périmée.',
 'Record a review':'Enregistrer une revue','Outcome':'Résultat','Proposed':'Proposée','Changes requested':'Modifications demandées','Human approval':'Approbation humaine','Approver':'Approbateur','Factual summary':'Résumé factuel','Review recorded':'Revue enregistrée','Approvals are statements: their author is not authenticated.':'Une approbation est déclarative : son auteur n’est pas authentifié.',
 'Brief for an assistant':'Brief pour un assistant','A short, provider-neutral text to paste into any assistant. Nothing is sent or started.':'Un texte court et neutre à coller dans n’importe quel assistant. Rien n’est envoyé ni lancé.','Task':'Tâche','Assistant':'Assistant','No task: explore the project':'Sans tâche : explorer le projet','Any assistant':'N’importe quel assistant','Generate':'Générer','Copy':'Copier','Copied':'Copié','Copy failed. Select the text instead.':'Copie impossible. Sélectionnez le texte.','Prepare in Mission Control':'Préparer dans Mission Control','Mission form filled. Review it before adding it to the queue.':'Formulaire de mission rempli. Relisez-le avant de l’ajouter à la file.',
 'Choose an existing physical project directory.':'Choisissez un dossier de projet existant (pas un lien).','Give the absolute path of the project.':'Indiquez le chemin absolu du projet.','Network project folders are not supported here.':'Les dossiers réseau ne sont pas pris en charge ici.',
 'Choose a project folder, not a drive root, your home directory or Agent Commons data.':'Choisissez un dossier de projet, pas la racine d’un lecteur, votre dossier personnel ou les données d’Agent Commons.',
 'The document changed since it was opened. Reload it before saving.':'Le document a changé depuis son ouverture. Rechargez-le avant d’enregistrer.','An empty document cannot replace a specification.':'Un document vide ne peut pas remplacer une spécification.','Specification documents are limited to 128 KB.':'Les documents de spécification sont limités à 128 Ko.',
 'Use a lowercase specification ID such as account-recovery.':'Utilisez un identifiant en minuscules, par exemple account-recovery.','A dependency does not exist.':'Une dépendance n’existe pas.','Affected modules must be relative project paths.':'Les modules concernés doivent être des chemins relatifs au projet.',
 'Standard and full tasks need a requirement, an acceptance criterion, an expected test and an affected module.':'Une tâche standard ou complète nécessite une exigence, un critère d’acceptation, un contrôle attendu et un module concerné.',
 'The SDD data changed since the preview. Preview the migration again.':'Les données SDD ont changé depuis l’aperçu. Rechargez la page avant de migrer.','Another process is writing to this SDD project. Try again.':'Un autre processus écrit dans ce projet SDD. Réessayez.','An operation is already running.':'Une opération est déjà en cours.',
 'Handoff':'Passation','What was done':'Ce qui a été fait','Decisions':'Décisions','What remains':'Ce qui reste','Blockers':'Blocages','Save handoff':'Enregistrer la passation','Handoff saved':'Passation enregistrée','No handoff yet.':'Aucune passation.'
});
FR_PATTERNS.push(
 [/^Task (T-\d+) needs current verified evidence\. Run its checks first\.$/,id=>'La tâche '+id+' nécessite une preuve vérifiée et à jour. Lancez d’abord ses contrôles.'],
 [/^Task (T-\d+) has incomplete dependencies\.$/,id=>'La tâche '+id+' a des dépendances non terminées.'],
 [/^Tasks done: (\d+) \/ (\d+)$/,(a,b)=>'Tâches terminées : '+a+' / '+b],
 [/^Sentinel SDD (\S+): (\d+) tasks, (\d+) handoffs, (\d+) validations, (\d+) audits, (\d+) reviews\.$/,(v,a,b,c,d,e)=>'Sentinel SDD '+v+' : '+a+' tâches, '+b+' passations, '+c+' validations, '+d+' audits, '+e+' revues.'],
 [/^These commands will run in the project: (.+)\. They execute its own code\.$/,c=>'Ces commandes seront lancées dans le projet : '+c+'. Elles exécutent son propre code.']);

const body=$('sdd-body'),picker=$('sdd-project');
const STATUS={planned:'Planned',in_progress:'In progress',blocked:'Blocked',done:'Done'};
const MODES=[['quick','Quick','Isolated fix: tasks and tests.'],['standard','Standard','Feature: requirements, technical approach, tasks and tests.'],['full','Full','New product or redesign: the seven documents.']];
let projects=[],current='',view=null,tab='specs',openSpec='',openDocument='',draft=null,statusFilter='',specFilter='',briefTask='',briefText='',briefAgent='',generation=0,listed=false;

const dirty=()=>Boolean(draft&&draft.text!==draft.saved);
const canLeave=()=>!dirty()||confirm(tr('Discard the unsaved changes?'));
const post=(action,data)=>request('/api/action',{action,project:current,...data});
const query=(route,data)=>request(route+'?'+new URLSearchParams({id:current,...data}));
function button(label,run,css){const b=node('button',label,css||'btn small');b.type='button';if(run)b.addEventListener('click',run);return b}
function option(value,label,raw){const o=(raw?rawNode:node)('option',label);o.value=value;return o}
function select(options,value,label){const s=node('select',null,'field');s.append(...options);s.value=value;if(label)s.setAttribute('aria-label',label);return s}
function field(label,control){const l=node('label',label);control.classList.add('field');l.append(control);return l}
function input(type){const i=document.createElement(type==='textarea'?'textarea':'input');if(type!=='textarea')i.type='text';i.autocomplete='off';return i}
function panel(...children){const p=node('div',null,'panel');p.append(...children);return p}
function more(title,content){const d=node('details',null,'sdd-more');d.append(node('summary',title),content);return d}
function tag(text,tone){return node('span',text,'tag '+(tone||''))}
/** Runs one mutation: disables its control, reports the server message, then reloads the real state. */
async function act(control,run,done){
  if(control)control.disabled=true;
  try{const result=await run();if(done)showToast(done);await loadProject();return result}
  catch(error){showToast(error.message||'Operation failed.',true);return null}
  finally{if(control&&control.isConnected)control.disabled=false;translateUI()}
}
function form(controls,label,submit){
  const f=node('form',null,'sdd-form'),b=button(label,null,'btn primary');b.type='submit';
  const row=node('div',null,'actions');row.append(b);f.append(...controls,row);
  f.addEventListener('submit',event=>{event.preventDefault();void submit(b)});return f;
}
function modeSelect(value){return select(MODES.map(([id,label])=>option(id,label)),value)}

async function loadProjects(prefer){
  projects=(await request('/api/sdd')).projects;
  clear(picker);
  for(const item of projects)picker.append(option(item.id,item.name,true));
  if(prefer)current=prefer;
  if(!projects.some(item=>item.id===current))current=projects[0]?.id||'';
  picker.value=current;picker.hidden=!projects.length;
  // A background reload must not close a form the user has just opened.
  if(!projects.length)$('sdd-add-box').open=true;else if(!listed)$('sdd-add-box').open=false;
  listed=true;$('sdd-forget').hidden=!projects.length;
  const chosen=projects.find(item=>item.id===current);picker.title=chosen?chosen.path:'';
}
async function loadProject(){
  const mine=++generation;
  if(!current){view=null;render();return}
  if(projects.find(item=>item.id===current)?.state==='unavailable'){view={state:'unavailable'};render();return}
  const loaded=await query('/api/sdd/project',{});
  if(mine!==generation)return;
  view=loaded;render();
}
async function open(prefer){
  try{await loadProjects(prefer);await loadProject()}
  catch(error){view=null;clear(body);body.append(node('p',error.message,'empty'));translateUI()}
}
function reset(){openSpec='';openDocument='';draft=null;briefTask='';briefText='';statusFilter='';specFilter=''}

function render(){
  // A rebuild must not send keyboard users back to the top of the page.
  const key=body.contains(document.activeElement)?document.activeElement.dataset.focusKey:null;
  clear(body);
  if(!view)body.append(node('p','No project yet. Add its folder to start.','empty'));
  else if(view.state==='unavailable')body.append(node('p','This project folder is unavailable. Reconnect its drive or remove it from the list.','empty'));
  else if(view.state==='legacy')renderMigration();
  else if(view.state==='uninitialized')renderInit();
  else renderWorkspace();
  translateUI();
  if(key)focusByKey(key)?.focus({preventScroll:true});
}
function renderInit(){
  const set=node('fieldset',null,'sdd-modes');set.append(node('legend','Choose the level of detail'));
  for(const [id,label,detail] of MODES){
    const line=node('label',null,'check'),radio=document.createElement('input'),copy=node('span');
    radio.type='radio';radio.name='sdd-mode';radio.value=id;radio.checked=id==='standard';
    copy.append(node('span',label),node('small',detail));line.append(radio,copy);set.append(line);
  }
  const start=button('Initialize',()=>{
    const mode=set.querySelector('input:checked').value;
    modal('Initialize SDD in this project','Creates .agent-commons/sdd/ in the project. Existing files are not changed.','Initialize',async()=>{
      await post('sdd-init',{mode,approved:true});showToast('Project initialized');await open();
    });
  },'btn primary');
  body.append(panel(set,start));
}
function renderMigration(){
  const plan=view.migration,c=plan.counts,box=panel(node('h2','Import this Sentinel SDD project'));
  box.append(plan.status==='ready'?node('p','Sentinel SDD '+plan.sourceVersion+': '+c.tasks+' tasks, '+c.handoffs+' handoffs, '+c.validations+' validations, '+c.audits+' audits, '+c.reviews+' reviews.'):rawNode('p',plan.message));
  for(const note of plan.notes)box.append(rawNode('p',note,'subtle'));
  if(plan.status==='ready')box.append(button('Migrate',()=>modal('Confirm migration','A verified backup is created first. The former folder and specs/ are not modified.','Migrate',async()=>{
    await post('sdd-migrate',{approved:true,expectedRevision:plan.revision});showToast('Migration completed');await open();
  }),'btn primary'));
  body.append(box);
}
function renderWorkspace(){
  const total=view.tasks.length,done=view.inspection.taskCounts.done;
  const head=node('div',null,'sdd-head'),progress=node('div',null,'sdd-progress'),bar=document.createElement('progress');
  bar.max=total||1;bar.value=done;bar.setAttribute('aria-label','Tasks');
  progress.append(bar,node('span','Tasks done: '+done+' / '+total));
  const tags=node('div',null,'sdd-tags');tags.append(tag(view.mode));for(const item of view.inspection.stack)tags.append(rawNode('span',item,'tag'));
  head.append(progress,tags);
  const tabs=node('div',null,'catalog-switch');tabs.setAttribute('role','group');tabs.setAttribute('aria-label','Specification sections');
  for(const [id,label] of [['specs','Specifications'],['tasks','Tasks'],['audit','Audit and evidence'],['brief','Brief and handoff']]){
    const b=button(label,()=>{if(tab===id||!canLeave())return;if(dirty())draft.text=draft.saved;tab=id;render()},tab===id?'active':'');
    b.dataset.sddTab=id;b.dataset.focusKey='sdd-tab:'+id;b.setAttribute('aria-pressed',String(tab===id));tabs.append(b);
  }
  body.append(panel(head),tabs);
  ({specs:renderSpecs,tasks:renderTasks,audit:renderAudit,brief:renderBrief})[tab]();
}

async function showDocument(spec,name){
  if(!canLeave())return;
  try{
    const loaded=await query('/api/sdd/document',{spec,document:name});
    openSpec=spec;openDocument=name;draft={sha:loaded.sha256,saved:loaded.content,text:loaded.content};render();
  }catch(error){showToast(error.message,true)}
}
function renderSpecs(){
  const layout=node('div',null,'sdd-layout'),side=node('div'),main=node('div');
  const list=node('ul',null,'sdd-specs');
  for(const spec of view.specs){
    const item=node('li'),b=rawNode('button',spec.id);b.type='button';b.dataset.focusKey='sdd-spec:'+spec.id;
    b.setAttribute('aria-current',String(spec.id===openSpec));
    const linked=view.tasks.filter(task=>task.specId===spec.id);
    b.append(rawNode('small',tr(spec.mode)+' · '+linked.filter(task=>task.status==='done').length+'/'+linked.length));
    b.addEventListener('click',()=>{if(spec.documents.length)void showDocument(spec.id,spec.documents[0]);else showToast('Some documents are missing.',true)});
    item.append(b);list.append(item);
  }
  side.append(view.specs.length?list:node('p','No specification yet. Create the first one below.'));
  const id=input('text'),mode=modeSelect(view.mode);id.required=true;id.pattern='[a-z0-9][a-z0-9\\-]{1,63}';id.placeholder='account-recovery';id.id='sdd-spec-id';
  const create=form([field('Identifier',id),field('Level of detail',mode)],'Create',b=>{
    if(!canLeave())return;draft=null;const name=id.value.trim();
    return act(b,()=>post('sdd-spec-new',{spec:name,mode:mode.value}),'Specification created').then(made=>{if(made)return showDocument(name,view.specs.find(item=>item.id===name).documents[0])});
  });
  const creation=more('New specification',create);creation.open=!view.specs.length;side.append(creation);
  const spec=view.specs.find(item=>item.id===openSpec);
  if(!spec||!draft)main.append(node('p','Select a specification to read or edit its documents.','empty'));
  else{
    main.append(rawNode('h2',spec.id));
    const names=node('div',null,'catalog-switch');names.setAttribute('role','group');names.setAttribute('aria-label','Documents');
    for(const name of spec.documents){const b=rawNode('button',name,name===openDocument?'active':'');b.type='button';b.dataset.focusKey='sdd-doc:'+name;b.setAttribute('aria-pressed',String(name===openDocument));b.addEventListener('click',()=>{if(name!==openDocument)void showDocument(spec.id,name)});names.append(b)}
    const editor=input('textarea');editor.className='field sdd-editor';editor.id='sdd-editor';editor.spellcheck=false;editor.value=draft.text;editor.setAttribute('aria-label','Document content');
    const save=button('Save',async()=>{
      save.disabled=true;
      try{
        const sent=draft.text,result=await request('/api/sdd/document',{project:current,spec:openSpec,document:openDocument,expectedSha256:draft.sha,content:sent});
        draft.sha=result.sha256;draft.saved=sent;showToast('Document saved');
      }catch(error){showToast(error.message,true)}
      sync();
    },'btn primary');
    const label=node('span','','subtle');label.setAttribute('role','status');
    const sync=()=>{save.disabled=!dirty();label.textContent=dirty()?'Unsaved changes':'Saved version';translateUI()};
    editor.addEventListener('input',()=>{draft.text=editor.value;sync()});
    const row=node('div',null,'actions mt-14');row.append(save,button('Reload',()=>void showDocument(openSpec,openDocument),'btn'),label);
    main.append(names,editor,row);sync();
  }
  layout.append(side,main);body.append(panel(layout));
}

function renderTasks(){
  const box=panel(),filters=node('div',null,'filter-row');
  const byStatus=select([option('','All statuses'),...Object.entries(STATUS).map(([id,label])=>option(id,label))],statusFilter,'Filter by status');
  const bySpec=select([option('','All specifications'),...view.specs.map(spec=>option(spec.id,spec.id,true))],specFilter,'Filter by specification');
  byStatus.dataset.focusKey='sdd-filter-status';bySpec.dataset.focusKey='sdd-filter-spec';
  byStatus.addEventListener('change',()=>{statusFilter=byStatus.value;render()});bySpec.addEventListener('change',()=>{specFilter=bySpec.value;render()});
  filters.append(byStatus,bySpec);box.append(filters);
  const shown=view.tasks.filter(task=>(!statusFilter||task.status===statusFilter)&&(!specFilter||task.specId===specFilter));
  if(!shown.length)box.append(node('p','No task matches.','empty'));
  for(const task of shown){
    const line=node('div',null,'row-item'),copy=node('div'),side=node('div',null,'sdd-task-side');line.dataset.sddTask=task.id;
    copy.append(rawNode('strong',task.id+' · '+task.title),rawNode('small',[task.specId,tr(task.priority||'medium'),...(task.dependsOn.length?['← '+task.dependsOn.join(', ')]:[]),...(task.blocker?[task.blocker]:[])].join(' · ')));
    const status=select(Object.entries(STATUS).map(([id,label])=>option(id,label)),task.status);status.setAttribute('aria-label',task.id+' status');status.dataset.focusKey='sdd-status:'+task.id;
    const change=(control,data)=>act(control,()=>post('sdd-task-set',{task:task.id,...data}),'Task updated').then(result=>{if(!result)render()});
    status.addEventListener('change',()=>{
      line.querySelector('.sdd-block')?.remove();
      if(status.value!=='blocked'){void change(status,{status:status.value});return}
      const ask=node('form',null,'sdd-block'),reason=input('text');reason.className='field';reason.required=true;reason.maxLength=300;reason.setAttribute('aria-label','Blocking reason');reason.placeholder='Blocking reason';
      const ok=button('Confirm',null,'btn small primary');ok.type='submit';ask.append(reason,ok);
      ask.addEventListener('submit',event=>{event.preventDefault();void change(ok,{status:'blocked',blocker:reason.value})});
      line.append(ask);translateUI();reason.focus();
    });
    side.append(tag(task.verified?'verified':'no evidence',task.verified?'good':''),status);
    if(task.specId!=='project')side.append(button('Check',()=>void runChecks(task.id),'btn small ghost'));
    side.append(button('Brief',()=>{briefTask=task.id;briefText='';tab='brief';render()},'btn small ghost'));
    line.append(copy,side);box.append(line);
  }
  if(!view.specs.length)box.append(node('p','Create a specification before adding tasks.','subtle'));
  else{
    const spec=select(view.specs.map(item=>option(item.id,item.id,true)),specFilter||openSpec||view.specs[0].id),title=input('text'),priority=select(['critical','high','medium','low'].map(item=>option(item,item)),'medium');
    title.required=true;title.maxLength=200;
    const [requirements,acceptance,tests,modules,dependsOn]=['FR-001','AC-001','test','src',''].map(hint=>{const area=input('textarea');area.placeholder=hint;area.rows=2;return area});acceptance.required=true;
    const columns=node('div',null,'sdd-columns');
    columns.append(field('Requirements, one per line',requirements),field('Acceptance criteria, one per line',acceptance),field('Expected checks, one per line',tests),field('Affected modules, one per line',modules),field('Depends on, one task per line',dependsOn),field('Priority',priority));
    box.append(more('Add a task',form([field('Title',title),field('Specification',spec),columns],'Add a task',b=>act(b,()=>post('sdd-task-add',{spec:spec.value,title:title.value,priority:priority.value,requirements:requirements.value,acceptance:acceptance.value,tests:tests.value,modules:modules.value,dependsOn:dependsOn.value}),'Task added'))));
  }
  body.append(box);
}

async function runChecks(task){
  try{
    const plan=await post('sdd-verify-preview',{task});
    if(!plan.commands.length){showToast('No supported package.json script was found.',true);return}
    modal('Execute project scripts','These commands will run in the project: '+plan.commands.join(', ')+'. They execute its own code.','Run checks',async()=>{
      const result=await post('sdd-verify',{task,approved:true});
      const failed=result.results.some(item=>item.status!=='passed'&&item.status!=='skipped');
      showToast(result.changedFiles?'A check changed project files, so this evidence is already outdated.':'Checks finished and recorded',failed||result.changedFiles);
      tab='audit';await loadProject();
    });
  }catch(error){showToast(error.message,true)}
}
function renderAudit(){
  const audit=view.audit,box=panel(),head=node('div',null,'sdd-head'),intro=node('div');
  intro.append(node('h2','Traceability audit'),node('p','Checks documents, links and evidence. Nothing is executed.'));
  const run=button('Run audit',()=>void act(run,()=>post('sdd-audit'),'Audit completed'),'btn primary');run.dataset.focusKey='sdd-audit-run';
  head.append(intro,run);box.append(head);
  if(!audit)box.append(node('p','Not run yet.','subtle'));
  else{
    box.append(rawNode('p',new Date(audit.createdAt).toLocaleString(),'subtle'));
    if(!audit.findings.length)box.append(node('p','No finding.'));
    for(const item of audit.findings){const line=node('div',null,'sdd-finding');line.append(tag(item.severity,item.severity==='error'?'bad':item.severity==='warning'?'warn':''),rawNode('span',item.message));box.append(line)}
    if(audit.closures.length)box.append(node('h3','Closure','mt-18'));
    for(const item of audit.closures){const line=node('div',null,'sdd-finding');line.append(tag(item.ready?'ready for approval':'open',item.ready?'good':''),rawNode('span',item.specId+': '+item.reasons.join(' ')));box.append(line)}
  }
  const proof=panel(),proofHead=node('div',null,'sdd-head');
  proofHead.append(node('h2','Evidence'),button('Run project checks',()=>void runChecks(''),'btn'));proof.append(proofHead);
  if(!view.evidence.length)proof.append(node('p','No evidence recorded yet.','subtle'));
  for(const item of view.evidence){
    const line=node('div',null,'row-item'),copy=node('div'),tags=node('div',null,'sdd-task-side');
    copy.append(rawNode('strong',item.check+(item.taskId?' · '+item.taskId:'')),rawNode('small',(item.finishedAt?new Date(item.finishedAt).toLocaleString():item.id)+' · '+(item.durationMs/1000).toFixed(1)+' s'));
    tags.append(tag(item.status,item.status==='passed'?'good':item.status==='skipped'?'':'bad'),tag(item.integrity,item.integrity==='verified'?'good':item.integrity==='invalid'?'bad':'warn'));
    line.append(copy,tags);proof.append(line);
  }
  if(view.specs.length){
    const spec=select(view.specs.map(item=>option(item.id,item.id,true)),view.specs[0].id),outcome=select([option('proposed','Proposed'),option('changes_requested','Changes requested'),option('human_approved','Human approval')],'proposed');
    const approver=input('text'),who=field('Approver',approver),summary=input('textarea');who.hidden=true;summary.required=true;
    outcome.addEventListener('change',()=>{who.hidden=outcome.value!=='human_approved';approver.required=!who.hidden});
    proof.append(more('Record a review',form([field('Specification',spec),field('Outcome',outcome),who,field('Factual summary',summary),node('p','Approvals are statements: their author is not authenticated.','subtle')],'Record a review',b=>act(b,()=>post('sdd-review',{spec:spec.value,outcome:outcome.value,summary:summary.value,approver:approver.value}),'Review recorded'))));
  }
  body.append(box,proof);
}

function renderBrief(){
  const box=panel(node('h2','Brief for an assistant'),node('p','A short, provider-neutral text to paste into any assistant. Nothing is sent or started.'));
  const task=select([option('','No task: explore the project'),...view.tasks.map(item=>option(item.id,item.id+' · '+item.title,true))],briefTask,'Task');
  const agent=select([option('','Any assistant'),...(state?.inventory?.agents||[]).filter(item=>item.installed).map(item=>option(item.id,item.name,true))],briefAgent,'Assistant');
  const row=node('div',null,'filter-row'),generate=button('Generate',async()=>{
    try{briefTask=task.value;briefAgent=agent.value;briefText=(await query('/api/sdd/brief',{task:briefTask,agent:briefAgent})).brief;render()}
    catch(error){showToast(error.message,true)}
  },'btn primary');
  generate.dataset.focusKey='sdd-brief';
  row.append(task,agent,generate);box.append(row);
  if(briefText){
    const text=rawNode('pre',briefText,'result-box');text.id='sdd-brief';text.tabIndex=0;box.append(text);
    const actions=node('div',null,'actions mt-14');
    actions.append(button('Copy',async()=>{try{await navigator.clipboard.writeText(briefText);showToast('Copied')}catch{showToast('Copy failed. Select the text instead.',true)}},'btn'));
    const chosen=view.tasks.find(item=>item.id===briefTask);
    if(chosen)actions.append(button('Prepare in Mission Control',()=>{
      // Fills the existing form only: queueing and permissions stay in Mission Control.
      const spec=view.specs.find(item=>item.id===chosen.specId);
      $('mission-workspace').value=view.project.path;
      $('mission-goal').value=('Implement '+chosen.id+': '+chosen.title+'.'+(spec?' Read '+spec.documents.map(name=>'specs/'+spec.id+'/'+name+'.md').join(', ')+' first.':'')+' Done when: '+chosen.acceptance.join('; ')).slice(0,2000);
      go('missions');showToast('Mission form filled. Review it before adding it to the queue.');
    },'btn ghost'));
    box.append(actions);
  }
  const notes=panel(node('h2','Handoff'));
  if(!view.handoffs.length)notes.append(node('p','No handoff yet.','subtle'));
  for(const item of view.handoffs){
    const line=node('div',null,'row-item'),copy=node('div');
    copy.append(rawNode('strong',item.summary),rawNode('small',[new Date(item.at).toLocaleString(),item.decisions,item.remaining,item.blockers].filter(Boolean).join(' · ')));line.append(copy);notes.append(line);
  }
  const summary=input('textarea'),decisions=input('textarea'),remaining=input('textarea'),blockers=input('textarea');summary.required=true;
  const columns=node('div',null,'sdd-columns');columns.append(field('Decisions',decisions),field('What remains',remaining));
  notes.append(more('Save handoff',form([field('What was done',summary),columns,field('Blockers',blockers)],'Save handoff',b=>act(b,()=>post('sdd-handoff',{summary:summary.value,decisions:decisions.value,remaining:remaining.value,blockers:blockers.value}),'Handoff saved'))));
  body.append(box,notes);
}

picker.addEventListener('change',()=>{if(!canLeave()){picker.value=current;return}reset();current=picker.value;void open(current)});
$('sdd-add').addEventListener('submit',async event=>{
  event.preventDefault();if(!canLeave())return;
  try{const added=await request('/api/action',{action:'sdd-project-add',path:$('sdd-path').value.trim()});$('sdd-path').value='';$('sdd-add-box').open=false;reset();showToast('Project added');await open(added.project.id)}
  catch(error){showToast(error.message,true)}
});
$('sdd-forget').addEventListener('click',async()=>{
  if(!current||!canLeave())return;
  try{await post('sdd-project-remove');reset();current='';showToast('Project removed from the list');await open()}
  catch(error){showToast(error.message,true)}
});
window.addEventListener('beforeunload',event=>{if(dirty())event.preventDefault()});
const page=$('page-sdd');
new MutationObserver(()=>{if(page.classList.contains('active')&&!dirty())void open()}).observe(page,{attributes:true,attributeFilter:['class']});
translateUI();
})();
`;
