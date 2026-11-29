"use strict";
/* Mon budget Ar — PWA hors ligne.
   1) Tout est enregistré d'abord sur le téléphone (IndexedDB) : l'app marche sans Internet.
   2) Dès qu'il y a du réseau et une connexion Google, tout est recopié dans un Google Sheets
      « Mon budget Ar — données » de ton Drive (onglets Journal, Postes, Groupes…). */
{
/* ================= constantes et outils ================= */
// Budget de départ : postes seulement, montants à 0 (ce code est public).
// Les vrais montants se saisissent dans l'onglet Budget et restent sur le téléphone + Google Drive.
const DEF = [
 ["Revenu","Salaire banque",0,"mois"],["Revenu","Salaire Mvola",0,"mois"],["Revenu","Intérêt sur prêt",0,"mois"],
 ["Épargne","Fonds d'urgence",0,"mois",0,0,50],["Épargne","Projet",0,"mois",0,0,30],["Épargne","Long terme",0,"mois",0,0,20],
 ["Fixe","Loyer mensuel",0,"mois"],["Fixe","Repas hebdomadaire",0,"semaine"],["Fixe","Électricité",0,"mois"],["Fixe","Fibre",0,"mois"],
 ["Fixe","Cotisation familiale",0,"mois"],["Fixe","Abonnement salle",0,"mois"],["Fixe","Serviette hygiénique",0,"mois"],["Fixe","Gaz",0,"mois"],
 ["Variable","Sortie",0,"mois"],["Variable","Restos",0,"mois"],["Variable","Huile",0,"mois"],["Variable","Produits ménagers + Sousou",0,"mois"],
 ["Variable","Épices",0,"mois"],["Variable","Provisions mensuelles",0,"mois"],["Variable","Autre dépense (imprévu)",0,"mois"]
].map((d,i)=>({id:"p"+i,type:d[0],nom:d[1],montant:d[2],freq:d[3],...(d[0]==="Épargne"?{objectif:d[4],depart:d[5],part:d[6]}:{})}));
const COL={Revenu:"#1f9d55","Épargne":"#2563eb",Fixe:"#7c3aed",Variable:"#e07b00"},PAL=["#0891b2","#db2777","#65a30d","#a16207","#475569","#0d9488"];
const FREQ={mois:["par mois",1],semaine:["par semaine",52/12],"2mois":["tous les 2 mois",1/2],"3mois":["tous les 3 mois",1/3],an:["par an",1/12]};
const MOIS=["Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"];
// séparateur de milliers : espace insécable normale (bien visible, ne coupe jamais un nombre)
const NB="\u00a0";
const grp=d=>d.replace(/\B(?=(\d{3})+(?!\d))/g,NB);
const ar=n=>{const v=Math.round(n||0);return(v<0?"-":"")+grp(String(Math.abs(v)))+NB+"Ar"};
// valeur affichée dans un champ de saisie : « 1418259 » → « 1 418 259 »
const fi=v=>{const d=String(v??"").replace(/\D/g,"").replace(/^0+(?=\d)/,"");return d?grp(d):""};
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const mensuel=p=>Math.round((+p.montant||0)*(FREQ[p.freq]||FREQ.mois)[1]/100)*100;
const pad=n=>String(n).padStart(2,"0");
const today=()=>{const d=new Date();return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())};
const parseAr=s=>Math.round(+String(s).replace(/[^\d,.-]/g,"").replace(",","."))||0;
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const clone=o=>JSON.parse(JSON.stringify(o));
// dates « AAAA-MM-JJ » : +n jours, mois voisin, dernier jour du mois, affichage court
const addJ=(iso,n)=>{const[y,m,d]=iso.split("-").map(Number),t=new Date(Date.UTC(y,m-1,d+n));return t.getUTCFullYear()+"-"+pad(t.getUTCMonth()+1)+"-"+pad(t.getUTCDate())};
const moisDec=(m,k)=>{let[y,mm]=m.split("-").map(Number);mm+=k;while(mm<1){mm+=12;y--}while(mm>12){mm-=12;y++}return y+"-"+pad(mm)};
const finCal=m=>{const[y,mm]=m.split("-").map(Number);return m+"-"+pad(new Date(y,mm,0).getDate())};
const fd=(iso,an)=>new Date(iso+"T12:00").toLocaleDateString("fr-FR",{day:"numeric",month:"short",...(an?{year:"numeric"}:{})});
const MOTIFS=["Objectif atteint","Urgence","Autre"];
// moyens de paiement des dépenses : sert à savoir combien retirer en espèces / laisser sur MVola ou en banque
const PAY=["Espèces","MVola","Banque"],PAYC={"Espèces":"#a16207",MVola:"#db2777",Banque:"#475569"};
const PAYTXT={"Espèces":"à retirer en espèces",MVola:"à garder sur MVola",Banque:"à garder en banque"};
// investissements : mise de fonds, retour du capital, bénéfice
const INV=["Investir","Retour","Bénéfice"],INVC="#0891b2";
const INVL={Investir:"Mise de fonds",Retour:"Retour de fonds",Bénéfice:"Bénéfice"};
const app=document.getElementById("app");
const CLIENT_ID=((window.BUDGET_CONFIG||{}).clientId||"").trim();

/* ================= état ================= */
// L = ce qui est enregistré sur le téléphone ; S = état de l'écran
let L=null;
const S={postes:[],groupes:[],couleurs:{},periodes:{},perEdit:false,perForm:null,add:{type:"Variable",freq:"mois"},mois:today().slice(0,7),vue:"mois",epv:"epargne",tx:[],ep:[],deb:[],inv:[],ready:false,form:{type:"Dépense",poste:null},sync:{state:"idle",msg:""}};
const P=id=>S.postes.find(p=>p.id===id);
const isDep=t=>t!=="Revenu"&&t!=="Épargne"&&t!=="Investissement"&&t!=="Transfert";
// compte (Banque, MVola, Espèces) : celui choisi sur le poste, sinon deviné d'après son nom et son type
const defPay=p=>!p?"Espèces":/mvola/i.test(p.nom)?"MVola":/banque/i.test(p.nom)?"Banque":p.type==="Revenu"||p.type==="Épargne"?"Banque":"Espèces";
const pPay=p=>PAY.includes(p&&p.pay)?p.pay:defPay(p);
const payDe=t=>PAY.includes(t.pay)?t.pay:t.type==="Déblocage"||INV.includes(t.type)?"Banque":pPay(P(t.poste));
// la ligne passe-t-elle par un compte du budget ? (pas les déblocages hors budget ni les opérations entre poche et investissement)
const aCompte=t=>t.type==="Déblocage"?!t.hors:INV.includes(t.type)?!t.ep:true;
const isTr=t=>t.type==="Transfert";
const signe=t=>["Revenu","Déblocage","Retour","Bénéfice"].includes(t.type)?1:-1;
const libPay=type=>type==="Revenu"?"Reçu sur":type==="Épargne"?"Versé depuis":type==="Déblocage"?"Versé sur":type==="Investir"?"Payé depuis":INV.includes(type)?"Reçu sur":"Payé en";
const isInv=t=>INV.includes(t.type);
const col=t=>S.couleurs[t]||COL[t]||"#475569";
const sw=t=>`<span class="sw" style="background:${esc(col(t))}"></span>`;
const types=()=>["Revenu","Épargne",...S.groupes];
const lab=t=>t==="Revenu"?"Revenus":t==="Épargne"?"Poches d'épargne":t==="Fixe"?"Dépenses fixes":t==="Variable"?"Dépenses variables":"Dépenses – "+t;
function applyCfg(){S.postes=clone(L.cfg.postes);S.groupes=[...L.cfg.groupes];S.couleurs={...L.cfg.couleurs};S.periodes=clone(L.cfg.periodes||{});S.soldes=clone(L.cfg.soldes||{})}

/* ================= périodes de budget (de paie à paie) =================
   Un « mois » de budget peut avoir ses propres dates : ex. Décembre = du 26 nov. au 24 déc.,
   car la paie reçue fin novembre finance décembre. Sans dates, c'est le mois calendaire,
   raccourci si un mois voisin a des dates qui empiètent dessus. */
function periode(m){
 const s=S.periodes[m];if(s)return{d:s.d,f:s.f,perso:true};
 let d=m+"-01",f=finCal(m);const a=S.periodes[moisDec(m,-1)],b=S.periodes[moisDec(m,1)];
 if(a&&a.f>=d)d=addJ(a.f,1);if(b&&b.d<=f)f=addJ(b.d,-1);
 return{d,f,perso:false};
}
// à quel mois de budget appartient une date
function moisDe(date){
 for(const[m,p]of Object.entries(S.periodes))if(date>=p.d&&date<=p.f)return m;
 const m=date.slice(0,7),p=S.periodes[m];
 if(p)return date>p.f?moisDec(m,1):moisDec(m,-1);
 return m;
}

/* ================= stockage sur le téléphone (IndexedDB) ================= */
const idb={
 db:null,
 open(){return this.db||(this.db=new Promise((res,rej)=>{const r=indexedDB.open("mon-budget-ar",1);r.onupgradeneeded=()=>r.result.createObjectStore("kv");r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)}))},
 async get(k){const db=await this.open();return new Promise((res,rej)=>{const r=db.transaction("kv").objectStore("kv").get(k);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})},
 async set(k,v){const db=await this.open();return new Promise((res,rej)=>{const t=db.transaction("kv","readwrite");t.objectStore("kv").put(v,k);t.oncomplete=()=>res();t.onerror=()=>rej(t.error)})}
};
async function persist(){try{await idb.set("etat",L)}catch(e){toast("Impossible d'enregistrer sur le téléphone : "+(e.message||e))}}

const store={
 async upd(t){const i=L.tx.findIndex(x=>x.id===t.id);if(i<0)return;L.tx[i]=t;L.pending++;await persist();this.emit();syncSoon()},
 emit(){L.tx.forEach(t=>t.mois=moisDe(t.date));S.tx=L.tx.filter(t=>t.mois===S.mois);S.ep=L.tx.filter(t=>t.type==="Épargne");S.deb=L.tx.filter(t=>t.type==="Déblocage");S.inv=L.tx.filter(isInv);render()},
 async add(t){L.tx.push(t);delete L.del[t.id];L.pending++;await persist();this.emit();syncSoon()},
 async del(id){L.tx=L.tx.filter(x=>x.id!==id);L.del[id]=Date.now();L.pending++;await persist();this.emit();syncSoon()},
 async saveConfig(c){L.cfg=clone(c);L.cfgTs=Date.now();L.pending++;await persist();syncSoon()}
};

async function boot(){
 try{L=await idb.get("etat")}catch(e){}
 if(!L)L={tx:[],del:{},cfg:{postes:DEF,groupes:["Fixe","Variable"],couleurs:{}},cfgTs:0,pending:0,sheetId:null,email:null,lastSync:0};
 try{navigator.storage&&navigator.storage.persist&&navigator.storage.persist()}catch(e){}
 try{const t=JSON.parse(localStorage.getItem("gtok")||"null");if(t&&t.e>Date.now()){G.token=t.t;G.exp=t.e}}catch(e){}
 applyCfg();S.mois=moisDe(today());S.ready=true;store.emit();syncSoon(300);
}

/* ================= Google : connexion ================= */
const G={token:null,exp:0,client:null,wait:null,lastAuto:0};
const SCOPE="https://www.googleapis.com/auth/drive.file";
const tokenOk=()=>G.token&&Date.now()<G.exp;
function initGis(){
 if(G.client||!CLIENT_ID||!(window.google&&google.accounts&&google.accounts.oauth2))return;
 G.client=google.accounts.oauth2.initTokenClient({client_id:CLIENT_ID,scope:SCOPE,
  callback:r=>{const w=G.wait;G.wait=null;if(!w)return;
   if(r.error)return w.rej(new Error(r.error_description||r.error));
   G.token=r.access_token;G.exp=Date.now()+((+r.expires_in||3600)-120)*1000;
   try{localStorage.setItem("gtok",JSON.stringify({t:G.token,e:G.exp}))}catch(e){}
   w.res()},
  error_callback:e=>{const w=G.wait;G.wait=null;if(w)w.rej(new Error(e&&e.type==="popup_closed"?"connexion annulée":"connexion impossible ("+(e&&e.type||"?")+")"))}});
}
window.onGisLoad=()=>{initGis();render()};
// à appeler pendant un appui (sinon le navigateur bloque la fenêtre Google)
function login(prompt){
 return new Promise((res,rej)=>{
  initGis();
  if(!G.client)return rej(new Error(navigator.onLine?"le service de connexion Google ne s'est pas chargé, recharge l'app":"pas de connexion Internet"));
  G.wait={res,rej};
  G.client.requestAccessToken({prompt,hint:L.email||undefined});
 });
}
async function connect(first){
 try{
  setSync("busy","Connexion à Google…");
  await login(first?"select_account":"");
  const me=await api("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)");
  L.email=me.user&&me.user.emailAddress||L.email;await persist();
  await sync();
 }catch(e){setSync("err",e.message||String(e))}
}
// reconnexion discrète quand l'utilisateur appuie sur Enregistrer et que l'accès a expiré (1 h)
function relogIfNeeded(){
 if(!CLIENT_ID||!L.email||tokenOk()||!navigator.onLine||Date.now()-G.lastAuto<10*60e3)return;
 G.lastAuto=Date.now();
 login("").then(()=>syncSoon(500)).catch(()=>{});
}
function logout(){
 try{if(G.token&&window.google)google.accounts.oauth2.revoke(G.token,()=>{})}catch(e){}
 G.token=null;G.exp=0;try{localStorage.removeItem("gtok")}catch(e){}
 L.email=null;persist();setSync("idle","");toast("Déconnecté de Google. Tes données restent sur ce téléphone.");
}
async function api(url,opt={}){
 if(!tokenOk())throw Object.assign(new Error("connexion Google expirée"),{auth:true});
 const r=await fetch(url,{...opt,headers:{Authorization:"Bearer "+G.token,"Content-Type":"application/json"}});
 if(r.status===401){G.token=null;throw Object.assign(new Error("connexion Google expirée"),{auth:true})}
 if(!r.ok){let m="erreur "+r.status;try{m=(await r.json()).error.message||m}catch(e){}throw new Error(m)}
 return r.status===204?null:r.json();
}

/* ================= Google Sheets : synchronisation ================= */
const SH="https://sheets.googleapis.com/v4/spreadsheets";
const SHEET_NAME="Mon budget Ar — données";
const TABS=[
 ["Journal",["Date","Poste","Type","Montant (Ar)","Note","Mois","ID","ID poste","Horodatage","Motif du déblocage","Compté dans le mois","Compte","Poche (investissement)","Modifié le (horodatage)"]],
 ["Postes",["ID","Type","Nom","Montant","Fréquence","Objectif","Déjà épargné / investi","% du surplus","Compte"]],
 ["Groupes",["Groupe","Couleur"]],
 ["Supprimés",["ID","Supprimé le (horodatage)"]],
 ["Réglages",["Clé","Valeur"]]
];
const COLS={Journal:"N",Postes:"I",Groupes:"B",Supprimés:"B",Réglages:"B"};
const serial=iso=>{const[y,m,d]=iso.split("-").map(Number);return Date.UTC(y,m-1,d)/864e5+25569};
function toISO(v){
 if(typeof v==="number"&&v>0){const d=new Date(Math.round((v-25569)*864e5));return d.getUTCFullYear()+"-"+pad(d.getUTCMonth()+1)+"-"+pad(d.getUTCDate())}
 const s=String(v||"").trim();let m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);if(m)return m[1]+"-"+pad(m[2])+"-"+pad(m[3]);
 m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);if(m)return m[3]+"-"+pad(m[2])+"-"+pad(m[1]);return null;
}
const hdr=v=>({userEnteredValue:{stringValue:v},userEnteredFormat:{textFormat:{bold:true,foregroundColor:{red:1,green:1,blue:1}},backgroundColor:{red:.12,green:.22,blue:.39}}});
async function ensureSheet(){
 if(L.sheetId){try{await api(`${SH}/${L.sheetId}?fields=spreadsheetId`);return L.sheetId}catch(e){if(e.auth)throw e;L.sheetId=null}}
 // déjà créé depuis un autre appareil ?
 const q=encodeURIComponent(`name='${SHEET_NAME}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`);
 const f=await api(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&orderBy=createdTime`);
 if(f.files&&f.files.length){L.sheetId=f.files[0].id;await persist();return L.sheetId}
 const s=await api(SH,{method:"POST",body:JSON.stringify({
  properties:{title:SHEET_NAME,locale:"fr_FR",timeZone:"Indian/Antananarivo"},
  sheets:TABS.map(([title,h],i)=>({properties:{sheetId:i+1,title,gridProperties:{frozenRowCount:1}},data:[{startRow:0,startColumn:0,rowData:[{values:h.map(hdr)}]}]}))})});
 L.sheetId=s.spreadsheetId;await persist();
 const fmt=(c,type,pattern)=>({repeatCell:{range:{sheetId:1,startRowIndex:1,startColumnIndex:c,endColumnIndex:c+1},cell:{userEnteredFormat:{numberFormat:{type,pattern}}},fields:"userEnteredFormat.numberFormat"}});
 const width=(c,px)=>({updateDimensionProperties:{range:{sheetId:1,dimension:"COLUMNS",startIndex:c,endIndex:c+1},properties:{pixelSize:px},fields:"pixelSize"}});
 await api(`${SH}/${L.sheetId}:batchUpdate`,{method:"POST",body:JSON.stringify({requests:[fmt(0,"DATE","dd/mm/yyyy"),fmt(3,"NUMBER",'#,##0" Ar"'),width(1,220),width(4,220)]})});
 return L.sheetId;
}
function readRemote(vr){
 const [vj,vp,vg,vd,vs]=vr.map(v=>v.values||[]);
 let fix=false;
 const postes=vp.filter(r=>r[0]!==undefined&&r[0]!==""&&r[2]).map(r=>{
  const p={id:String(r[0]),type:String(r[1]||"Variable"),nom:String(r[2]),montant:+r[3]||0,freq:String(r[4]||"mois")};
  if(p.type==="Épargne"){p.objectif=+r[5]||0;p.depart=+r[6]||0;p.part=+r[7]||0}
  else if(p.type==="Investissement")p.depart=+r[6]||0;
  if(p.type!=="Investissement"&&PAY.includes(String(r[8]||"")))p.pay=String(r[8]);
  return p});
 const couleurs={};vg.forEach(r=>{if(r[0]&&r[1])couleurs[String(r[0])]=String(r[1])});
 const groupes=vg.map(r=>String(r[0]||"")).filter(g=>g&&g!=="Revenu"&&g!=="Épargne");
 const byName={};(postes.length?postes:L.cfg.postes).forEach(p=>byName[p.nom.toLowerCase()]=p);
 const byId={};(postes.length?postes:L.cfg.postes).forEach(p=>byId[p.id]=p);
 const tx=[];
 vj.forEach(r=>{const date=toISO(r[0]),m=+r[3];if(!date||!m)return;
  let pid=String(r[7]||""),type=String(r[2]||"");
  if(!pid&&type!=="Transfert"){const p=byName[String(r[1]||"").toLowerCase()];if(!p)return;pid=p.id;fix=true}
  if(!type){type=(byId[pid]||{}).type||"Variable";fix=true}
  let id=String(r[6]||"");if(!id){id=uid();fix=true}
  const t={id,date,mois:date.slice(0,7),poste:pid,type,montant:m,note:String(r[4]||""),ts:+r[8]||0};
  if(type==="Déblocage"){t.motif=String(r[9]||"Autre");t.hors=String(r[10]||"")==="Non"}
  if(PAY.includes(String(r[11]||"")))t.pay=String(r[11]);
  if(INV.includes(type))t.ep=String(r[12]||"");
  if(type==="Transfert")t.vers=String(r[12]||"Espèces");
  if(+r[13])t.u=+r[13];
  tx.push(t)});
 const del={};vd.forEach(r=>{if(r[0])del[String(r[0])]=+r[1]||1});
 const reg={},periodes={},soldes={};vs.forEach(r=>{if(!r[0])return;const k=String(r[0]);reg[k]=r[1];
  const pm=k.match(/^Période (\d{4}-\d{2})$/),pv=String(r[1]||"").match(/(\d{4}-\d{2}-\d{2}).*?(\d{4}-\d{2}-\d{2})/);
  if(pm&&pv)periodes[pm[1]]={d:pv[1],f:pv[2]};
  const sm=k.match(/^Solde (\d{4}-\d{2}) (Espèces|MVola|Banque) (début|en main)$/);
  if(sm&&r[1]!==""&&r[1]!==undefined){const o=soldes[sm[1]]||(soldes[sm[1]]={d:{},f:{}});o[sm[3]==="début"?"d":"f"][sm[2]]=+r[1]||0}});
 return{postes,groupes,couleurs,periodes,soldes,tx,del,cfgTs:+reg.configTs||0,fix};
}
let syncing=false,again=false,timer=null;
function syncSoon(ms=1500){clearTimeout(timer);timer=setTimeout(()=>sync().catch(()=>{}),ms);renderSync()}
async function sync(){
 if(!CLIENT_ID||!L.email){renderSync();return}
 if(!navigator.onLine){setSync("offline");return}
 if(!tokenOk()){setSync("auth");return}
 if(syncing){again=true;return}
 syncing=true;setSync("busy","Sauvegarde…");
 const p0=L.pending;
 try{
  const id=await ensureSheet();
  const ranges=TABS.map(([t])=>`${t}!A2:${COLS[t]}`);
  const got=await api(`${SH}/${id}/values:batchGet?${ranges.map(r=>"ranges="+encodeURIComponent(r)).join("&")}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
  const R=readRemote(got.valueRanges);
  // fusion (calculée d'un coup, sans attente, pour ne rien perdre de ce qui est noté pendant la sauvegarde)
  const del={...R.del};for(const[k,v]of Object.entries(L.del))del[k]=Math.max(del[k]||0,v);
  const map=new Map();R.tx.forEach(t=>map.set(t.id,t));L.tx.forEach(t=>{const r=map.get(t.id);if(!r||(t.u||0)>=(r.u||0))map.set(t.id,t)});
  const merged=[...map.values()].filter(t=>!del[t.id]);
  const remoteIds=new Set(R.tx.map(t=>t.id));
  let cfgChanged=false;
  if(R.postes.length&&R.cfgTs>L.cfgTs){L.cfg={postes:R.postes,groupes:R.groupes.length?R.groupes:L.cfg.groupes,couleurs:R.couleurs,periodes:R.periodes,soldes:R.soldes};L.cfgTs=R.cfgTs;cfgChanged=true}
  const needWrite=L.pending>0||R.fix||!R.postes.length||L.cfgTs>R.cfgTs||merged.length!==R.tx.length||merged.some(t=>!remoteIds.has(t.id))||R.tx.some(r=>{const t=map.get(r.id);return t&&(t.u||0)!==(r.u||0)})||Object.keys(del).length!==Object.keys(R.del).length;
  L.tx=merged;L.del=del;
  if(cfgChanged)applyCfg();
  await persist();store.emit();
  if(needWrite)await writeAll(id);
  L.pending=Math.max(0,L.pending-p0);L.lastSync=Date.now();await persist();
  setSync("ok");
 }catch(e){
  if(e.auth)setSync("auth");else if(!navigator.onLine)setSync("offline");else setSync("err",e.message||String(e));
 }finally{syncing=false;if(again){again=false;syncSoon(200)}}
}
async function writeAll(id){
 const name={};L.cfg.postes.forEach(p=>name[p.id]=p.nom);
 const rows={
  Journal:[...L.tx].sort((a,b)=>(a.date+(a.ts||0)).localeCompare(b.date+(b.ts||0))).map(t=>[serial(t.date),isTr(t)?`${t.pay} → ${t.vers}`:name[t.poste]||"Poste supprimé",t.type,+t.montant||0,t.note||"",t.mois,t.id,t.poste,t.ts||0,...(t.type==="Déblocage"?[t.motif||"Autre",t.hors?"Non":"Oui"]:["",""]),aCompte(t)?payDe(t):"",isInv(t)?t.ep||"":isTr(t)?t.vers:"",t.u||""]),
  Postes:L.cfg.postes.map(p=>{const e=p.type==="Épargne",iv=p.type==="Investissement";return[p.id,p.type,p.nom,+p.montant||0,p.freq||"mois",e?+p.objectif||0:"",e||iv?+p.depart||0:"",e?+p.part||0:"",iv?"":pPay(p)]}),
  Groupes:[...L.cfg.groupes.map(g=>[g,L.cfg.couleurs[g]||""]),...["Revenu","Épargne"].filter(k=>L.cfg.couleurs[k]).map(k=>[k,L.cfg.couleurs[k]])],
  Supprimés:Object.entries(L.del).map(([k,v])=>[k,v]),
  Réglages:[["configTs",L.cfgTs],["Dernière sauvegarde",new Date().toLocaleString("fr-FR")],...Object.entries(L.cfg.periodes||{}).sort().map(([m,p])=>["Période "+m,p.d+" au "+p.f]),
   ...Object.entries(L.cfg.soldes||{}).sort().flatMap(([m,o])=>[["d","début"],["f","en main"]].flatMap(([c,l])=>PAY.filter(k=>o[c]&&o[c][k]!==undefined).map(k=>["Solde "+m+" "+k+" "+l,o[c][k]])))]
 };
 const data=Object.entries(rows).filter(([,v])=>v.length).map(([t,v])=>({range:`${t}!A2`,values:v}));
 // en-têtes des colonnes ajoutées après coup (Sheets créés avant les déblocages)
 data.push({range:"Journal!J1",values:[TABS[0][1].slice(9)]},{range:"Postes!G1",values:[TABS[1][1].slice(6)]});
 if(data.length)await api(`${SH}/${id}/values:batchUpdate`,{method:"POST",body:JSON.stringify({valueInputOption:"RAW",data})});
 // efface les anciennes lignes en trop sous les données
 await api(`${SH}/${id}/values:batchClear`,{method:"POST",body:JSON.stringify({ranges:Object.entries(rows).map(([t,v])=>`${t}!A${v.length+2}:${COLS[t]}`)})});
}
function setSync(state,msg=""){S.sync={state,msg};renderSync()}
addEventListener("online",()=>syncSoon(500));
addEventListener("offline",()=>setSync("offline"));
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&S.ready)syncSoon(800)});

function syncHTML(){
 const n=L?L.pending:0,att=n?` · ${n} modification${n>1?"s":""} en attente`:"";
 if(!CLIENT_ID)return`<div class="sync"><span><i class="dot"></i>Mode local : données sur ce téléphone uniquement</span></div>`;
 if(!L.email)return`<div class="sync"><span><i class="dot wait"></i>Pas encore sauvegardé sur Drive</span><button data-login="1">Connecter Drive</button></div>`;
 const st=S.sync.state;
 if(!navigator.onLine||st==="offline")return`<div class="sync"><span><i class="dot wait"></i>Hors ligne${att||" · tout est enregistré sur le téléphone"}</span></div>`;
 if(st==="busy")return`<div class="sync"><span><i class="dot wait"></i>${esc(S.sync.msg||"Sauvegarde…")}</span></div>`;
 if(st==="err")return`<div class="sync err"><span><i class="dot err"></i>Sauvegarde impossible : ${esc(S.sync.msg)}</span><button data-sync="1">Réessayer</button></div>`;
 if(st==="auth"||!tokenOk())return n?`<div class="sync"><span><i class="dot wait"></i>${n} modification${n>1?"s":""} à sauvegarder</span><button data-login="1">Sauvegarder</button></div>`
  :`<div class="sync"><span><i class="dot ok"></i>À jour sur Drive${L.lastSync?" · "+heure(L.lastSync):""}</span></div>`;
 return`<div class="sync"><span><i class="dot ${n?"wait":"ok"}"></i>${n?"Sauvegarde en attente"+att:"✓ Sauvegardé sur Drive"+(L.lastSync?" · "+heure(L.lastSync):"")}</span></div>`;
}
const heure=ts=>{const d=new Date(ts),j=new Date().toDateString()===d.toDateString();return(j?"":d.toLocaleDateString("fr-FR",{day:"numeric",month:"short"})+" ")+d.toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})};
function renderSync(){const el=document.getElementById("sync");if(el&&L)el.outerHTML=syncHTML().replace('<div class="sync','<div id="sync" class="sync')}

/* ================= calculs ================= */
// investissements passés par le budget du mois (sans poche) : mise de fonds = sortie, retour/bénéfice = entrée
const invOut=l=>somme(l.filter(t=>t.type==="Investir"&&!t.ep));
const invIn=l=>somme(l.filter(t=>(t.type==="Retour"||t.type==="Bénéfice")&&!t.ep));
// effet d'une liste de lignes sur les poches d'épargne (filtrée sur une poche si id)
const fluxEp=(l,id)=>l.reduce((a,t)=>{const m=+t.montant||0;
 if(t.type==="Épargne"&&(!id||t.poste===id))return a+m;
 if(t.type==="Déblocage"&&(!id||t.poste===id))return a-m;
 if(isInv(t)&&t.ep&&(!id||t.ep===id))return a+(t.type==="Investir"?-m:m);
 return a},0);
function bilan(){
 const reel={};for(const t of S.tx)if(t.type!=="Déblocage"&&!isInv(t)&&!isTr(t))reel[t.poste]=(reel[t.poste]||0)+(+t.montant||0);
 const sum=(type,f)=>S.postes.filter(p=>p.type===type).reduce((a,p)=>a+f(p),0);
 const R=t=>S.tx.filter(x=>x.type===t).reduce((a,x)=>a+(+x.montant||0),0);
 const rev=R("Revenu"),ep=R("Épargne"),dep=S.groupes.reduce((a,g)=>a+R(g),0);
 // déblocages d'épargne (exceptions) : seuls ceux « comptés dans le mois » entrent dans le reste
 const D=h=>S.tx.filter(x=>x.type==="Déblocage"&&!!x.hors===h).reduce((a,x)=>a+(+x.montant||0),0);
 const deb=D(false),debH=D(true);
 const iO=invOut(S.tx),iI=invIn(S.tx);
 return{reel,rev,ep,dep,deb,debH,iO,iI,reste:rev+deb-ep-dep-iO+iI,pRev:sum("Revenu",mensuel),pEp:sum("Épargne",mensuel),pDep:S.groupes.reduce((a,g)=>a+sum(g,mensuel),0)};
}
const poches=()=>S.postes.filter(p=>p.type==="Épargne");
function somme(l){return l.reduce((a,t)=>a+(+t.montant||0),0)}
const debloque=p=>somme(S.deb.filter(t=>t.poste===p.id));
const solde=p=>(+p.depart||0)+fluxEp(L.tx,p.id);
// un investissement : capital engagé (encore dehors), total misé, retours et bénéfices
const placements=()=>S.postes.filter(p=>p.type==="Investissement");
function invest(p){const l=S.inv.filter(t=>t.poste===p.id),k=x=>somme(l.filter(t=>t.type===x));
 const mise=(+p.depart||0)+k("Investir"),ret=k("Retour"),ben=k("Bénéfice");
 return{mise,ret,ben,encours:mise-ret,rdt:mise?ben/mise*100:0,n:l.length}}
// reste par compte (Banque, MVola, Espèces) pour le mois :
// prévu = revenus prévus − épargne et dépenses prévues ; réel = tout ce qui est entré − sorti sur ce compte
// à payer / attendu = ce qui reste à sortir / à recevoir sur chaque poste, rangé selon le compte du poste
function comptes(b){
 const o={};PAY.forEach(k=>o[k]={prevu:0,reel:0,aPayer:0,attendu:0,n:0});
 S.postes.filter(p=>p.type==="Revenu"||p.type==="Épargne"||S.groupes.includes(p.type)).forEach(p=>{
  const x=o[pPay(p)],pv=mensuel(p),r=b.reel[p.id]||0;
  if(p.type==="Revenu"){x.prevu+=pv;x.attendu+=Math.max(0,pv-r)}else{x.prevu-=pv;x.aPayer+=Math.max(0,pv-r)}});
 S.tx.filter(aCompte).forEach(t=>{const x=o[payDe(t)],m=+t.montant||0;if(!x)return;x.n++;
  if(isTr(t)){x.reel-=m;if(o[t.vers]){o[t.vers].reel+=m;o[t.vers].n++}}else x.reel+=signe(t)*m});
 PAY.forEach(k=>{const x=o[k];x.fin=x.reel+x.attendu-x.aPayer});
 return o}
// prévu / réel par catégorie (revenus, épargne, chaque groupe de dépenses)
function categories(b){
 const r=t=>somme(S.tx.filter(x=>x.type===t)),pv=t=>S.postes.filter(p=>p.type===t).reduce((a,p)=>a+mensuel(p),0);
 return types().map(t=>({t,nom:lab(t),c:col(t),prevu:pv(t),reel:r(t)})).filter(x=>x.prevu||x.reel);
}
/* graphe prévu / réel : deux barres fines par ligne (prévu en clair, réel plein), même échelle pour toutes les lignes,
   ligne du zéro quand une valeur est négative ; le montant est toujours écrit à côté (jamais la couleur seule) */
function pairChart(rows,leg=["Prévu","Réel"]){
 const all=rows.flatMap(r=>[r.prevu,r.reel??0]),lo=Math.min(0,...all),hi=Math.max(0,...all),span=Math.max(1,hi-lo),z=-lo/span*100;
 const bar=(v,cls,c,lbl)=>{const w=Math.abs(v)/span*100;return`<div class="pb ${cls}" role="img" aria-label="${esc(lbl)}"><i style="left:${v<0?z-w:z}%;width:${v?Math.max(w,1.2):0}%;--c:${esc(c)}"></i>${lo<0?`<b style="left:${z}%"></b>`:""}</div>`};
 const sg=v=>(v<0?"−":"")+ar(Math.abs(v)),L0=leg[0].toLowerCase(),L1=leg[1].toLowerCase();
 return`<div class="legend" aria-hidden="true"><span><i class="lg pv"></i>${esc(leg[0])}</span><span><i class="lg rl"></i>${esc(leg[1])}</span></div>`+rows.map(r=>`<div class="pr"><div class="l"><span class="n">${r.sw||`<span class="sw" style="background:${esc(r.c)}"></span>`}${esc(r.nom)}</span><span class="v${r.reel<0?" neg":""}">${r.reel==null?`<span class="mute" style="font-weight:400">${esc(L1)} : à saisir</span>`:sg(r.reel)}<small>${esc(L0)} ${sg(r.prevu)}</small></span></div>
  ${bar(r.prevu,"pv",r.c,`${r.nom}, ${L0} ${ar(r.prevu)}`)}${r.reel==null?"":bar(r.reel,"rl",r.c,`${r.nom}, ${L1} ${ar(r.reel)}`)}${r.sub?`<div class="st">${r.sub}</div>`:""}</div>`).join("");
}
const moisLabel=m=>MOIS[+m.slice(5)-1]+" "+m.slice(0,4);
function shiftMois(d){S.mois=moisDec(S.mois,d);S.perEdit=false;store.emit()}
// bandeau « Du 26 nov. au 24 déc. » + formulaire des dates de la période
function vPeriode(){
 const m=S.mois,p=periode(m),y=m.slice(0,4),an=p.d.slice(0,4)!==y||p.f.slice(0,4)!==y;
 if(!S.perEdit)return`<div class="per"><span>Du <b>${fd(p.d,an)}</b> au <b>${fd(p.f,an)}</b>${p.perso?"":" · mois calendaire"}</span><button data-per="1">${p.perso?"Modifier les dates":"Dates de paie"}</button></div>`;
 const prev=S.periodes[moisDec(m,-1)];
 const v=S.perForm||{d:p.perso?p.d:prev?addJ(prev.f,1):moisDec(m,-1)+"-25",f:p.perso?p.f:m+"-24"};
 return`<div class="card per-f"><b>Période du budget de ${esc(moisLabel(m))}</b>
 <p class="mute" style="margin:6px 0 0">Ta paie arrive entre le 24 et le 30 et sert au mois suivant : commence la période le jour où tu reçois la paie, termine-la la veille de la paie suivante.</p>
 <div class="duo"><label class="f">Début (jour de paie)<input id="pd" type="date" value="${esc(v.d)}"></label><label class="f">Fin<input id="pf" type="date" value="${esc(v.f)}"></label></div>
 <button class="btn sm" id="persave">Enregistrer la période</button>
 <div class="duo"><button class="btn ghost sm" data-perno="1">Annuler</button>${p.perso?`<button class="btn ghost sm" data-perdel="1">Mois calendaire</button>`:""}</div></div>`;
}
function shiftAn(d){S.mois=(+S.mois.slice(0,4)+d)+S.mois.slice(4);store.emit()}
function statut(type,r,pv){
 if(type==="Revenu")return r===0?(pv?"En attente":""):r>=pv?"✓ Reçu":"Partiel · manque "+ar(pv-r);
 if(type==="Épargne")return r===0?(pv?"À verser":""):r>=pv?"✓ Versé":"Partiel · manque "+ar(pv-r);
 if(r>pv)return"Dépassé de "+ar(r-pv);
 if(!pv)return"";
 return r===pv?"✓ Budget atteint":"Reste "+ar(pv-r);
}
function bilanAn(y){
 const tx=L.tx.filter(t=>t.mois.slice(0,4)===y),reel={};
 for(const t of tx)if(t.type!=="Déblocage"&&!isInv(t)&&!isTr(t))reel[t.poste]=(reel[t.poste]||0)+(+t.montant||0);
 const months=MOIS.map((nom,i)=>{const m=y+"-"+pad(i+1),l=tx.filter(t=>t.mois===m);
  const R=f=>l.filter(f).reduce((a,x)=>a+(+x.montant||0),0);
  const rev=R(t=>t.type==="Revenu"),ep=R(t=>t.type==="Épargne"),dep=R(t=>S.groupes.includes(t.type)),deb=R(t=>t.type==="Déblocage"&&!t.hors),inv=invIn(l)-invOut(l);
  return{m,nom,rev,ep,dep,deb,inv,reste:rev+deb-ep-dep+inv,n:l.length}});
 return{months,reel};
}
const stat=(t,label,v,sub)=>`<div class="stat"><span class="k">${sw(t)}${label}</span><b>${ar(v)}</b>${sub!==undefined?`<small>prévu ${ar(sub)}</small>`:""}</div>`;
const segVue=()=>`<div class="seg two" role="tablist">${[["mois","Mois"],["annee","Année"]].map(([k,l])=>`<button type="button" role="tab" aria-selected="${S.vue===k}" data-vue="${k}" class="${S.vue===k?"on":""}">${l}</button>`).join("")}</div>`;

/* ================= menus ouvrants =================
   Chaque section se replie : seul son titre (et son chiffre clé) reste visible, pour ne pas faire défiler toute la page.
   L'état ouvert / fermé est retenu sur ce téléphone. */
const OUV=(()=>{try{return JSON.parse(localStorage.getItem("ouvert")||"{}")}catch(e){return{}}})();
function sec(key,titre,aside,body,def=false){
 const o=key in OUV?OUV[key]:def;
 return`<details class="sec" data-sec="${esc(key)}"${o?" open":""}><summary><span class="t">${titre}</span>${aside?`<span class="a">${aside}</span>`:""}</summary><div class="sb">${body}</div></details>`;
}
/* ================= vues ================= */
function vAccueil(){
 if(S.vue==="annee")return vAnnee();
 const b=bilan(),neg=b.reste<0;
 const groups=types().map(type=>{
  const rows=S.postes.filter(p=>p.type===type).map(p=>{
   const pv=mensuel(p),r=b.reel[p.id]||0,over=isDep(type)&&r>pv,pct=pv?Math.min(100,r/pv*100):(r?100:0),st=statut(type,r,pv);
   return`<button class="row${over?" over":""}" style="--c:${esc(col(type))}" data-add="${esc(p.id)}"><div class="l"><span class="n">${esc(p.nom)}</span><span class="v">${ar(r)}<small>/ ${ar(pv)}</small></span></div><div class="bar"><i style="width:${pct}%;background:${esc(col(type))}"></i></div>${st?`<div class="st">${esc(st)}</div>`:""}</button>`}).join("");
  const ps=S.postes.filter(p=>p.type===type),tr=ps.reduce((a,p)=>a+(b.reel[p.id]||0),0),tp=ps.reduce((a,p)=>a+mensuel(p),0);
  return rows?sec("m:"+type,sw(type)+esc(lab(type)),`${ar(tr)}<small>/ ${ar(tp)}</small>`,rows):""}).join("");
 const split=b.reste>0?poches().map(p=>`${esc(p.nom)} : <b>${ar(b.reste*(+p.part||0)/100)}</b>`).join(" · "):"";
 const excep=(b.deb||b.debH?`<div class="excep"><b>Exception :</b> ${[b.deb?`${ar(b.deb)} débloqué de l'épargne, compté dans le reste`:"",b.debH?`${ar(b.debH)} débloqué hors budget`:""].filter(Boolean).join(" · ")}</div>`:"")
  +(b.iO||b.iI?`<div class="excep" style="border-color:${INVC}"><b>Investissement :</b> ${[b.iO?`${ar(b.iO)} investi depuis le budget`:"",b.iI?`${ar(b.iI)} de retours et bénéfices reçus`:""].filter(Boolean).join(" · ")}</div>`:"");
 return`${segVue()}<div class="top"><button class="iconbtn" data-m="-1" aria-label="Mois précédent">‹</button><h1>${moisLabel(S.mois)}</h1><button class="iconbtn" data-m="1" aria-label="Mois suivant">›</button></div>
 ${vPeriode()}<section class="hero${neg?" neg":""}"><div class="mute">${neg?"Dépassement ce mois-ci":"Reste du mois → à virer sur l'épargne"}</div>
 <div class="big">${ar(Math.abs(b.reste))}</div>
 <div class="mute">${neg?"À rattraper le mois prochain sur les variables, sans toucher à l'épargne.":b.reste>0?split:"Note tes revenus et dépenses pour voir ton reste."}</div>
 <div class="stats">${stat("Revenu","Revenus",b.rev,b.pRev)}${stat("Variable","Dépenses",b.dep,b.pDep)}${stat("Épargne","Épargne",b.ep,b.pEp)}</div>${excep}
 ${b.reste>0?`<button class="btn" id="virer">J'ai viré le surplus sur mes poches</button>`:""}</section><h2 style="margin-bottom:4px">Détail du mois</h2>${vComptes(b)}${vCats(b)}${groups}`;
}
// reste prévu / réel sur Banque, MVola, Espèces + combien retirer ou laisser sur chaque compte
// rapprochement par compte : ce que l'app calcule (solde de début + mouvements notés) face à ce que tu as vraiment en main
function soldesMois(m){const o=S.soldes[m]||{},pr=S.soldes[moisDec(m,-1)]||{};
 const d={},src={};PAY.forEach(k=>{if(o.d&&o.d[k]!==undefined){d[k]=o.d[k];src[k]="saisi"}else if(pr.f&&pr.f[k]!==undefined){d[k]=pr.f[k];src[k]="reporté"}});
 return{d,src,f:{...(o.f||{})}}}
function vComptes(b){
 const o=comptes(b),so=soldesMois(S.mois),sg=v=>(v<0?"−":"")+ar(Math.abs(v));
 const ks=PAY.filter(k=>o[k].prevu||o[k].reel||o[k].n||o[k].aPayer||so.d[k]!==undefined||so.f[k]!==undefined);
 const btns=`<div class="duo"><button class="btn sm" id="point">Ce que j'ai en main</button><button class="btn ghost sm" id="transf">Retrait / transfert</button></div>`;
 if(!ks.length)return sec("comptes",`<span class="sw" style="background:var(--ink)"></span>Mes comptes : calculé / en main`,"",`<p class="mute" style="margin:8px 0 0">Indique ce que tu as sur chaque compte pour comparer avec les calculs de l'app.</p>${btns}`);
 let ecT=0,nbF=0,manqueDeb=false;
 const rows=ks.map(k=>{const x=o[k],deb=so.d[k],fin=so.f[k];
  if(deb===undefined)manqueDeb=true;
  const calc=(deb||0)+x.reel,est=calc+x.attendu-x.aPayer,ec=fin===undefined?null:fin-calc;
  if(ec!==null){ecT+=ec;nbF++}
  const ecTxt=ec===null?"":ec===0?`<b class="okc">✓ tout correspond</b>`:ec<0?`<b class="warn">il manque ${ar(-ec)}</b> (dépense ou retrait non noté ?)`:`<b>${ar(ec)} en trop</b> (revenu non noté ?)`;
  return{nom:k,c:PAYC[k],prevu:calc,reel:fin===undefined?null:fin,sub:[deb===undefined?`<span class="warn">solde de début à saisir</span>`:`début ${sg(deb)}${so.src[k]==="reporté"?" (reporté)":""}`,
   ecTxt,x.aPayer?`encore à payer ${ar(x.aPayer)} ${PAYTXT[k]}`:"",x.attendu?`revenus attendus ${ar(x.attendu)}`:"",x.aPayer||x.attendu?`fin de mois estimée ${sg(est)}`:""].filter(Boolean).join(" · ")}});
 const aside=nbF?`${ecT===0?"✓":sg(ecT)}<small>${ecT===0?"tout correspond":"écart total"}</small>`:`<small>à faire le point</small>`;
 return sec("comptes",`<span class="sw" style="background:var(--ink)"></span>Mes comptes : calculé / en main`,aside,`<p class="mute" style="margin:8px 0 0"><b>Calculé</b> : solde de début de période + tout ce que tu as noté sur ce compte (revenus, dépenses, épargne, retraits…). <b>En main</b> : ce que tu as vraiment, compté ou lu sur ton relevé. L'écart montre ce qui n'a pas été noté.</p>
 ${manqueDeb?`<div class="excep">Indique une fois ce que tu avais sur chaque compte au début de la période : les mois suivants, le solde en main de fin sera reporté automatiquement.</div>`:""}${btns}${pairChart(rows,["Calculé","En main"])}`);
}
function vCats(b){
 const rows=categories(b).map(x=>{const d=x.t!=="Revenu"&&x.t!=="Épargne",e=x.prevu-x.reel;
  return{...x,sw:sw(x.t),sub:!x.prevu?"":d?(e<0?`<span class="warn">Dépassé de ${ar(-e)}</span>`:`Reste ${ar(e)} · ${Math.round(x.reel/x.prevu*100)} % utilisé`):(e>0?`${x.t==="Revenu"?"Manque":"À verser"} ${ar(e)}`:"✓ Atteint")}});
 return rows.length?sec("cats",`<span class="sw" style="background:var(--mute)"></span>Toutes les catégories (graphe)`,`${rows.length}<small>catégories</small>`,`<p class="mute" style="margin:8px 0 0">Prévu et réel du mois, sur la même échelle.</p>${pairChart(rows)}`):"";
}
function vAnnee(){
 const y=S.mois.slice(0,4),{months,reel}=bilanAn(y),cur=moisDe(today());
 const tot=k=>months.reduce((a,x)=>a+x[k],0);
 const surplus=months.reduce((a,x)=>a+Math.max(0,x.reste),0),depass=months.reduce((a,x)=>a+Math.max(0,-x.reste),0);
 const max=Math.max(1,...months.map(x=>Math.abs(x.reste)));
 const nb=y<cur.slice(0,4)?12:y>cur.slice(0,4)?0:+cur.slice(5);
 const mrows=months.map(x=>{const vide=!x.n,neg=x.reste<0,pct=Math.abs(x.reste)/max*100;
  return`<button class="row${neg?" over":""}" style="--c:${esc(neg?"var(--red)":col("Épargne"))}" data-goto="${x.m}"${vide&&x.m>cur?" disabled":""}><div class="l"><span class="n">${x.nom}</span><span class="v${neg?" neg":""}">${vide?"—":(neg?"−":"+")+ar(Math.abs(x.reste))}</span></div>
  ${vide?"":`<div class="bar"><i style="width:${pct}%;background:${neg?"var(--red)":esc(col("Épargne"))}"></i></div><div class="st">Revenus ${ar(x.rev)} · Dépenses ${ar(x.dep)} · Épargne ${ar(x.ep)}${x.deb?` · Débloqué ${ar(x.deb)}`:""}${x.inv?` · Invest. ${x.inv<0?"−":"+"}${ar(Math.abs(x.inv))}`:""}</div>`}</button>`}).join("");
 const groups=types().map(type=>{
  const rows=S.postes.filter(p=>p.type===type).map(p=>{
   const pv=mensuel(p)*nb,r=reel[p.id]||0,over=isDep(type)&&r>pv,pct=pv?Math.min(100,r/pv*100):(r?100:0),ecart=isDep(type)?pv-r:r-pv;
   return`<div class="row${over?" over":""}" style="--c:${esc(col(type))};cursor:default"><div class="l"><span class="n">${esc(p.nom)}</span><span class="v">${ar(r)}<small>/ ${ar(pv)}</small></span></div><div class="bar"><i style="width:${pct}%;background:${esc(col(type))}"></i></div><div class="st">Prévu sur l'année ${ar(mensuel(p)*12)}${nb&&(r||pv)?` · écart ${ecart<0?"−":"+"}${ar(Math.abs(ecart))}`:""}</div></div>`}).join("");
  const ps=S.postes.filter(p=>p.type===type),tr=ps.reduce((a,p)=>a+(reel[p.id]||0),0),tp=ps.reduce((a,p)=>a+mensuel(p)*nb,0);
  return rows?sec("a:"+type,sw(type)+esc(lab(type)),`${ar(tr)}<small>/ ${ar(tp)}</small>`,rows):""}).join("");
 return`${segVue()}<div class="top"><button class="iconbtn" data-y="-1" aria-label="Année précédente">‹</button><h1>Bilan ${y}</h1><button class="iconbtn" data-y="1" aria-label="Année suivante">›</button></div>
 <section class="hero"><div class="mute">Surplus cumulé de l'année</div><div class="big">${ar(surplus)}</div>
 <div class="mute">${depass?`<span class="warn">Dépassements : ${ar(depass)}</span>`:"Aucun dépassement cette année."}</div>
 <div class="stats">${stat("Revenu","Revenus",tot("rev"))}${stat("Variable","Dépenses",tot("dep"))}${stat("Épargne","Épargne",tot("ep"))}</div></section>
 <h2 style="margin-bottom:4px">Détail de l'année</h2>${sec("a:mois",`<span class="sw" style="background:${esc(col("Épargne"))}"></span>Reste mois par mois`,"",`<p class="mute" style="margin:8px 0 0">Touche un mois pour voir son détail.</p>${mrows}`)}
 <p class="mute" style="margin:14px 0 0">Réel vs prévu par poste · ${nb?`prévu à date : ${nb} mois (${nb===12?"année complète":"janvier → "+MOIS[nb-1].toLowerCase()}).`:"année pas encore commencée."}</p>${groups}`;
}
function vSaisir(){
 const f=S.form,cats=f.type==="Dépense"?S.groupes:[f.type];
 const chips=cats.map(c=>`${cats.length>1?`<div class="grp">${esc(c==="Fixe"?"Fixes":c==="Variable"?"Variables":c)}</div>`:""}<div class="chips">${S.postes.filter(p=>p.type===c).map(p=>`<button type="button" class="chip${f.poste===p.id?" on":""}" style="--c:${esc(col(c))}" data-p="${esc(p.id)}" aria-pressed="${f.poste===p.id}"><span class="sw" style="background:${esc(col(c))}"></span>${esc(p.nom)}</button>`).join("")}</div>`).join("");
 return`<h1>Noter un mouvement</h1><form id="fs">
 <label class="f" for="mt">Montant (Ar)</label><input id="mt" class="amount" inputmode="numeric" autocomplete="off" placeholder="0" value="${esc(fi(f.montant))}">
 <div class="seg">${["Dépense","Revenu","Épargne"].map(t=>`<button type="button" data-t="${t}" class="${f.type===t?"on":""}">${t}</button>`).join("")}</div>
 ${chips}
 ${(()=>{const v=PAY.includes(f.pay)?f.pay:f.type==="Dépense"?"Espèces":"Banque";return`<div class="grp" style="font-weight:700;color:var(--ink)">${libPay(f.type)}</div><div class="seg" style="margin-top:6px">${PAY.map(k=>`<button type="button" data-pay="${k}" class="${v===k?"on":""}" aria-pressed="${v===k}">${k}</button>`).join("")}</div>`})()}
 <label class="f">Date<input id="dt" type="date" value="${esc(f.date||today())}"></label>
 <label class="f">Note (facultatif)<input id="nt" value="${esc(f.note||"")}" placeholder="ex. courses Leader Price"></label>
 <button class="btn" id="save" ${f.poste?"":"disabled"}>Enregistrer</button></form>`;
}
function vHisto(){
 const list=[...S.tx].sort((a,b)=>(b.date+(b.ts||0)).localeCompare(a.date+(a.ts||0)));
 let last="";const rows=list.map(t=>{const p=P(t.poste),h=t.date!==last?`<div class="grp">${esc(new Date(t.date+"T12:00").toLocaleDateString("fr-FR",{weekday:"long",day:"numeric",month:"long"}))}</div>`:"";last=t.date;
  if(isTr(t))return h+`<div class="tx" style="--c:var(--mute)"><button class="d" data-edit="${esc(t.id)}" aria-label="Modifier ce transfert">${esc(payDe(t))} → ${esc(t.vers)}<small>Retrait / transfert${t.note?" · "+esc(t.note):""}</small></button><div class="m" style="color:var(--mute)">⇄ ${ar(t.montant)}</div><button class="del" data-del="${esc(t.id)}" aria-label="Supprimer">×</button></div>`;
  const db=t.type==="Déblocage",iv=isInv(t),c=db?"#e07b00":iv?INVC:col(t.type);
  const sign=t.type==="Revenu"?"+":t.type==="Épargne"?"→ ":db?"← ":iv?(t.type==="Investir"?"−":"+"):"−";
  const sous=db?`Déblocage · ${t.motif||"Autre"}${t.note?" — "+t.note:""}${t.hors?" · hors budget":""}`
   :iv?`${INVL[t.type]} · ${(t.type==="Investir"?"depuis ":"vers ")+(t.ep?(P(t.ep)||{}).nom||"poche supprimée":"le budget du mois")}${t.note?" — "+t.note:""}`
   :`${t.type==="Revenu"||t.type==="Épargne"?t.type+" · ":""}${payDe(t)}${t.note?" · "+t.note:""}`;
  const cpt=(db||iv)&&aCompte(t)?" · "+payDe(t):"";
  return h+`<div class="tx" style="--c:${esc(c)}"><button class="d" data-edit="${esc(t.id)}" aria-label="Modifier ${esc(p?p.nom:"cette ligne")}, ${esc(ar(t.montant))}">${esc(p?p.nom:"Poste supprimé")}<small>${esc(sous+cpt)}</small></button><div class="m" style="color:${t.type==="Revenu"||t.type==="Épargne"||db||iv?esc(c):"inherit"}">${sign}${ar(t.montant)}</div><button class="del" data-del="${esc(t.id)}" aria-label="Supprimer">×</button></div>`}).join("");
 return`<div class="top"><button class="iconbtn" data-m="-1" aria-label="Mois précédent">‹</button><h1>${moisLabel(S.mois)}</h1><button class="iconbtn" data-m="1" aria-label="Mois suivant">›</button></div>${vPeriode()}${rows?`<p class="mute" style="margin:0 0 4px">Touche une ligne pour la modifier.</p>`+rows:""}${rows?"":`<div class="empty">Rien de noté ce mois-ci.<br>Appuie sur le + jaune pour commencer.</div>`}`;
}
const segEp=()=>`<div class="seg two" role="tablist">${[["epargne","Épargne"],["invest","Investissements"]].map(([k,l])=>`<button type="button" role="tab" aria-selected="${S.epv===k}" data-epv="${k}" class="${S.epv===k?"on":""}">${l}</button>`).join("")}</div>`;
// patrimoine : tout l'argent mis de côté = poches d'épargne + capital encore placé dans les investissements
function vTotal(){
 const e=poches().reduce((a,p)=>a+solde(p),0),i=placements().reduce((a,p)=>a+invest(p).encours,0);
 return`<div class="alloc" style="margin:0 0 14px"><div class="mute">Patrimoine total</div><div style="font-size:clamp(24px,8vw,30px);font-weight:800;line-height:1.15;overflow-wrap:anywhere">${ar(e+i)}</div>
 <div class="legend" style="margin-top:6px"><span>${sw("Épargne")}Épargne ${ar(e)}</span><span><span class="sw" style="background:${INVC}"></span>Investi ${ar(i)}</span></div></div>`;
}
function vEpargne(){
 if(S.epv==="invest")return segEp()+vTotal()+vInvest();
 const ps=poches(),tot=ps.reduce((a,p)=>a+solde(p),0),obj=ps.reduce((a,p)=>a+(+p.objectif||0),0);
 const cards=ps.map(p=>{const s=solde(p),o=+p.objectif||0,pct=o?Math.min(100,Math.max(0,s)/o*100):0,db=debloque(p);
  return`<div class="card"><div class="l"><b>${esc(p.nom)}</b><span class="mute">${Math.round(pct)} %</span></div><div class="big">${ar(s)}</div><div class="bar"><i style="width:${pct}%;background:${esc(col("Épargne"))}"></i></div><div class="mute" style="margin-top:8px">Objectif ${ar(o)} · reste ${ar(Math.max(0,o-s))}<br>${ar(mensuel(p))}/mois · ${+p.part||0} % du surplus${db?`<br>Déjà débloqué : ${ar(db)}`:""}</div></div>`}).join("");
 return`${segEp()}${vTotal()}<h1>Mon épargne</h1><p class="mute">On y met, on n'y touche plus. Seule sortie possible : un déblocage exceptionnel et justifié, en bas de page.</p>
 <div class="card dark"><div>Total épargné</div><div class="big">${ar(tot)}</div><div style="opacity:.7;font-size:14px">sur un objectif de ${ar(obj)}</div></div>
 ${sec("e:poches",`${sw("Épargne")}Mes poches`,`${ps.length}<small>poche${ps.length>1?"s":""}</small>`,cards,true)}${histoEp()}${vDeblocages()}`;
}
// déblocages de fonds : hors des saisies ordinaires, une exception avec un motif
function vDeblocages(){
 const list=[...S.deb].sort((a,b)=>(b.date+(b.ts||0)).localeCompare(a.date+(a.ts||0)));
 const rows=list.map(t=>{const p=P(t.poste);
  return`<div class="tx" style="--c:#e07b00"><div class="d">${esc(p?p.nom:"Poche supprimée")} · ${esc(t.motif||"Autre")}<small>${esc(fd(t.date,true))}${t.note?" — "+esc(t.note):""} · ${t.hors?"hors budget":"compté dans "+esc(moisLabel(t.mois))}</small></div><div class="m" style="color:#e07b00">−${ar(t.montant)}</div><button class="del" data-del="${esc(t.id)}" aria-label="Annuler ce déblocage">×</button></div>`}).join("");
 const dispo=poches().some(p=>solde(p)>0);
 return sec("e:deb",`<span class="sw" style="background:#e07b00"></span>Déblocages · exceptions`,`${list.length}<small>déblocage${list.length>1?"s":""}</small>`,`
 <div class="alloc"><div class="mute">Pour sortir de l'argent d'une poche uniquement en cas d'exception : objectif atteint, urgence… Chaque déblocage est noté avec son motif.</div>
 <button class="btn ghost" id="debl"${dispo?"":" disabled"}>Débloquer des fonds…</button></div>
 ${rows||`<div class="empty" style="padding:16px 10px">Aucun déblocage : bravo, l'épargne est intacte.</div>`}`);
}
/* ---- investissements ---- */
function vInvest(){
 const iv=placements(),st=iv.map(p=>[p,invest(p)]);
 const T=k=>st.reduce((a,[,x])=>a+x[k],0),mise=T("mise"),ben=T("ben");
 const cards=st.map(([p,x])=>{const pct=x.mise?Math.min(100,x.ret/x.mise*100):0;
  return`<div class="card"><div class="l"><b>${esc(p.nom)}</b><span class="mute">${x.mise?(x.rdt>=0?"+":"")+x.rdt.toFixed(1).replace(".",",")+" %":""}</span></div>
  <div class="big">${ar(x.encours)}</div><div class="mute" style="margin-top:-2px">capital encore placé</div>
  <div class="bar" style="margin-top:8px"><i style="width:${pct}%;background:${INVC}"></i></div>
  <div class="mute" style="margin-top:8px">Investi ${ar(x.mise)}${+p.depart?` (dont ${ar(p.depart)} avant l'app)`:""}<br>Récupéré ${ar(x.ret)} · bénéfices <b class="okc">${ar(x.ben)}</b></div>
  <div class="duo"><button class="btn sm" data-iop="Investir" data-iv="${esc(p.id)}">Investir</button><button class="btn ghost sm" data-iop="Retour" data-iv="${esc(p.id)}">Retour de fonds</button></div>
  <div class="duo"><button class="btn ghost sm" data-iop="Bénéfice" data-iv="${esc(p.id)}">Bénéfice</button><button class="btn ghost sm" data-ived="${esc(p.id)}">Modifier</button></div></div>`}).join("");
 const list=[...S.inv].sort((a,b)=>(b.date+(b.ts||0)).localeCompare(a.date+(a.ts||0)));
 const rows=list.map(t=>{const p=P(t.poste),o=t.type==="Investir",src=t.ep?((P(t.ep)||{}).nom||"poche supprimée"):"budget du mois";
  return`<div class="tx" style="--c:${INVC}"><div class="d">${esc(p?p.nom:"Investissement supprimé")} · ${esc(INVL[t.type])}<small>${esc(fd(t.date,true))} · ${o?"depuis":"vers"} ${esc(src)}${t.note?" — "+esc(t.note):""}</small></div><div class="m" style="color:${INVC}">${o?"−":"+"}${ar(t.montant)}</div><button class="del" data-del="${esc(t.id)}" aria-label="Supprimer cette opération">×</button></div>`}).join("");
 return`<h1>Mes investissements</h1><p class="mute">L'argent investi peut venir du budget du mois ou d'une poche d'épargne ; les retours et bénéfices peuvent y retourner.</p>
 <div class="card dark"><div>Capital placé</div><div class="big">${ar(T("encours"))}</div><div style="opacity:.75;font-size:14px">Total investi ${ar(mise)} · récupéré ${ar(T("ret"))}<br>Bénéfices cumulés ${ar(ben)}${mise?` · rendement ${(ben/mise*100).toFixed(1).replace(".",",")} %`:""}</div></div>
 ${cards||`<div class="empty" style="padding:20px 10px">Aucun investissement pour l'instant.</div>`}
 <button class="btn" id="ivnew">+ Nouvel investissement</button>
 ${rows?sec("i:ops",`<span class="sw" style="background:${INVC}"></span>Toutes les opérations`,`${list.length}<small>opération${list.length>1?"s":""}</small>`,rows):""}`;
}
// créer / modifier un investissement (nom + capital déjà investi avant l'app)
function ouvrirPlacement(id){
 const p=id?P(id):null,x=p?invest(p):null;
 const sh=document.createElement("div");sh.className="sheet";
 sh.innerHTML=`<div class="p" role="dialog" aria-modal="true" aria-label="${p?"Modifier":"Nouvel"} investissement">
 <h2 style="margin-top:0">${p?"Modifier l'investissement":"Nouvel investissement"}</h2>
 <label class="f">Nom<input id="iv-n" value="${esc(p?p.nom:"")}" placeholder="ex. Commerce de riz, prêt à Hery, actions…"></label>
 <label class="f">Déjà investi avant l'app (Ar)<input id="iv-d" inputmode="numeric" value="${esc(fi(p?p.depart:""))}" placeholder="0"></label>
 <div class="mute" style="margin-top:4px">Capital placé avant de commencer à utiliser l'app. Il n'est pas retiré de ton budget ni de ton épargne.</div>
 <button class="btn" data-ok>Enregistrer</button>
 ${p?`<button class="btn ghost" data-rm>Supprimer cet investissement${x.n?` (et ses ${x.n} opération${x.n>1?"s":""})`:""}</button>`:""}
 <button class="btn ghost" data-no>Annuler</button></div>`;
 document.body.append(sh);sh.addEventListener("input",fmtInput);
 if(!p)setTimeout(()=>sh.querySelector("#iv-n").focus(),50);
 sh.addEventListener("click",async ev=>{
  if(ev.target===sh||ev.target.closest("[data-no]")){sh.remove();return}
  if(ev.target.closest("[data-rm]")){sh.remove();const old=clone(p),ops=S.inv.filter(t=>t.poste===p.id);
   S.postes=S.postes.filter(q=>q.id!==p.id);await store.saveConfig(cfgNow());for(const t of ops)await store.del(t.id);store.emit();
   toast(`« ${old.nom} » supprimé`,async()=>{S.postes.push(old);await store.saveConfig(cfgNow());for(const t of ops)await store.add(t)});return}
  if(!ev.target.closest("[data-ok]"))return;
  const nom=sh.querySelector("#iv-n").value.trim(),d=parseAr(sh.querySelector("#iv-d").value);
  if(!nom){toast("Donne un nom à l'investissement.");return}
  relogIfNeeded();sh.remove();
  if(p){p.nom=nom;p.depart=d}else S.postes.push({id:"p"+uid(),type:"Investissement",nom,montant:0,freq:"mois",depart:d});
  await store.saveConfig(cfgNow());store.emit();toast(`« ${nom} » enregistré`);
 });
}
// mise de fonds, retour de fonds ou bénéfice : depuis / vers le budget du mois ou une poche d'épargne
function ouvrirOpInvest(op,id){
 const F={op,poste:id||(placements()[0]||{}).id,ep:""};if(!F.poste)return;
 const sh=document.createElement("div");sh.className="sheet";
 const draw=()=>{
  const keep=k=>sh.querySelector("#"+k)?.value;
  const mt=keep("io-m")??"",nt=keep("io-n")??"",dt=keep("io-d")||today(),cp=keep("io-c")||"Banque";
  const p=P(F.poste),x=invest(p),o=F.op==="Investir";
  const srcs=[["","Budget du mois"+(o?" (sort du reste)":" (entre dans le reste)")],...poches().map(q=>[q.id,"Poche « "+q.nom+" » · "+ar(solde(q)).replace(/\u00a0/g," ")])];
  const info=F.op==="Retour"?`Capital encore placé : ${ar(x.encours)}. Un retour de fonds te rend ta mise ; ce qui dépasse est un bénéfice.`
   :F.op==="Bénéfice"?"Le gain gagné en plus de ta mise (intérêts, marge, dividendes…).":F.ep?`Disponible sur la poche : ${ar(solde(P(F.ep)))}`:"Cet argent sera compté comme une sortie du budget du mois.";
  sh.innerHTML=`<div class="p" role="dialog" aria-modal="true" aria-label="${esc(INVL[F.op])}">
  <h2 style="margin-top:0">${esc(INVL[F.op])}</h2>
  <div class="seg" style="margin-top:0">${INV.map(k=>`<button type="button" data-op="${k}" class="${F.op===k?"on":""}" aria-pressed="${F.op===k}">${k==="Retour"?"Retour":k==="Investir"?"Investir":"Bénéfice"}</button>`).join("")}</div>
  <label class="f">Investissement<select id="io-p">${placements().map(q=>`<option value="${esc(q.id)}"${q.id===F.poste?" selected":""}>${esc(q.nom)}</option>`).join("")}</select></label>
  <label class="f">Montant (Ar)<input id="io-m" class="amount" inputmode="numeric" autocomplete="off" placeholder="0" value="${esc(mt)}"></label>
  <label class="f">${o?"L'argent vient de":"L'argent va vers"}<select id="io-s">${srcs.map(([v,l])=>`<option value="${esc(v)}"${v===F.ep?" selected":""}>${esc(l)}</option>`).join("")}</select></label>
  ${F.ep?"":`<label class="f">${libPay(F.op)}<select id="io-c">${PAY.map(k=>`<option${k===cp?" selected":""}>${k}</option>`).join("")}</select></label>`}
  <div class="mute" style="margin-top:6px">${info}</div>
  <label class="f">Date<input id="io-d" type="date" value="${esc(dt)}"></label>
  <label class="f">Note (facultatif)<input id="io-n" value="${esc(nt)}" placeholder="ex. achat stock, remboursement partiel…"></label>
  <button class="btn" data-ok>Enregistrer</button><button class="btn ghost" data-no>Annuler</button></div>`;
 };
 draw();document.body.append(sh);
 sh.addEventListener("input",fmtInput);
 sh.addEventListener("change",e=>{if(e.target.id==="io-p"){F.poste=e.target.value;draw()}if(e.target.id==="io-s"){F.ep=e.target.value;draw()}});
 sh.addEventListener("click",async ev=>{
  if(ev.target===sh||ev.target.closest("[data-no]")){sh.remove();return}
  const b=ev.target.closest("[data-op]");if(b){F.op=b.dataset.op;draw();return}
  if(!ev.target.closest("[data-ok]"))return;
  const p=P(F.poste),x=invest(p),m=parseAr(sh.querySelector("#io-m").value),d=sh.querySelector("#io-d").value||today(),n=sh.querySelector("#io-n").value.trim();
  if(m<=0){toast("Saisis un montant positif.");return}
  if(F.op==="Investir"&&F.ep&&m>solde(P(F.ep))){toast(`Il n'y a que ${ar(solde(P(F.ep)))} sur « ${P(F.ep).nom} ».`);return}
  if(F.op==="Retour"&&m>x.encours){toast(`Seulement ${ar(x.encours)} de capital placé : note le surplus en bénéfice.`);return}
  relogIfNeeded();sh.remove();
  const t={id:uid(),date:d,mois:moisDe(d),poste:p.id,type:F.op,montant:m,ep:F.ep,note:n,ts:Date.now()};if(!F.ep)t.pay=sh.querySelector("#io-c").value;
  await store.add(t);toast(`${INVL[F.op]} : ${ar(m)} · ${p.nom}`,()=>store.del(t.id));
 });
}
function histoEp(){
 const y=S.mois.slice(0,4),ps=poches();
 let cumul=ps.reduce((a,p)=>a+(+p.depart||0),0)+fluxEp(L.tx.filter(t=>t.mois.slice(0,4)<y));
 const rows=MOIS.map((nom,i)=>{const m=y+"-"+pad(i+1),l=S.ep.filter(t=>t.mois===m),ld=S.deb.filter(t=>t.mois===m),li=S.inv.filter(t=>t.mois===m&&t.ep);if(!l.length&&!ld.length&&!li.length)return"";
  const v=somme(l),d=somme(ld),io=somme(li.filter(t=>t.type==="Investir")),ii=somme(li)-io;cumul+=v-d-io+ii;
  const det=ps.map(p=>{const s=somme(l.filter(t=>t.poste===p.id));return s?`${esc(p.nom)} ${ar(s)}`:""}).filter(Boolean).join(" · ");
  return`<div class="tx nodel" style="--c:${esc(col("Épargne"))}"><div class="d">${nom}<small>${[det,d?`<span style="color:#e07b00">débloqué ${ar(d)}</span>`:"",io?`<span style="color:${INVC}">investi ${ar(io)}</span>`:"",ii?`<span style="color:${INVC}">retour invest. ${ar(ii)}</span>`:""].filter(Boolean).join(" · ")}</small></div><div class="m" style="color:${esc(col("Épargne"))}">${v-d-io+ii?(v-d-io+ii>0?"+":"−")+ar(Math.abs(v-d-io+ii)):"—"}<small>solde ${ar(cumul)}</small></div></div>`}).join("");
 return sec("e:vers",`${sw("Épargne")}Versements par mois`,`${y}`,`<div class="top" style="margin:10px 0 6px"><button class="iconbtn" data-y="-1" aria-label="Année précédente">‹</button><h2>${y}</h2><button class="iconbtn" data-y="1" aria-label="Année suivante">›</button></div>${rows||`<div class="empty" style="padding:20px 10px">Aucun versement noté en ${y}.</div>`}`);
}
function vReglages(){
 const sum=t=>S.postes.filter(p=>p.type===t).reduce((a,p)=>a+mensuel(p),0);
 const reste=sum("Revenu")-sum("Épargne")-S.groupes.reduce((a,g)=>a+sum(g),0);
 const pp={};PAY.forEach(k=>pp[k]={e:0,s:0});S.postes.filter(p=>p.type==="Revenu"||p.type==="Épargne"||S.groupes.includes(p.type)).forEach(p=>pp[pPay(p)][p.type==="Revenu"?"e":"s"]+=mensuel(p));
 const payOpt=v=>PAY.map(k=>`<option${v===k?" selected":""}>${k}</option>`).join("");
 const parts=poches().reduce((a,p)=>a+(+p.part||0),0);
 const opt=v=>Object.entries(FREQ).map(([k,[l]])=>`<option value="${k}"${v===k?" selected":""}>${l}</option>`).join("");
 const A=S.add,tOpt=[...types().map(t=>[t,t==="Revenu"?"Revenu":t==="Épargne"?"Épargne (nouvelle poche)":t==="Fixe"?"Dépense fixe":t==="Variable"?"Dépense variable":"Dépense – "+t]),["__new","+ Nouveau groupe de dépenses…"]].map(([v,l])=>`<option value="${esc(v)}"${A.type===v?" selected":""}>${esc(l)}</option>`).join("");
 const form=`<div class="card" id="addf"><b>Ajouter une catégorie</b>
 <label class="f">Nom<input id="a-nom" value="${esc(A.nom||"")}" placeholder="ex. Transport, Freelance…"></label>
 <label class="f">Type<select id="a-type">${tOpt}</select></label>
 ${A.type==="__new"?`<label class="f">Nom du nouveau groupe<input id="a-grp" value="${esc(A.grp||"")}" placeholder="ex. Transport, Santé"></label>`:""}
 <div class="duo"><label class="f">Montant (Ar)<input id="a-mt" inputmode="numeric" value="${esc(fi(A.montant))}" placeholder="0"></label><label class="f">Fréquence<select id="a-fq">${opt(A.freq)}</select></label></div>
 ${`<label class="f">${libPay(A.type==="__new"?"Dépense":A.type)}<select id="a-pay">${payOpt(PAY.includes(A.pay)?A.pay:A.type==="Revenu"||A.type==="Épargne"?"Banque":"Espèces")}</select></label>`}
 ${A.type==="Épargne"?`<div class="duo"><label class="f">Objectif (Ar)<input id="a-obj" inputmode="numeric" value="${esc(fi(A.objectif))}"></label><label class="f">% du surplus<input id="a-part" inputmode="numeric" value="${esc(fi(A.part))}"></label></div>`:""}
 <button class="btn" id="addok">Ajouter</button></div>`;
 const grp=types().map(type=>sec("r:"+type,sw(type)+esc(lab(type)),`${ar(sum(type))}<small>/ mois</small>`,`<div class="gh" style="margin:10px 0 0"><span class="mute" style="flex:1">Couleur du groupe</span><input type="color" data-col="${esc(type)}" value="${esc(col(type))}" aria-label="Couleur de ${esc(lab(type))}">${isDep(type)&&!S.postes.some(p=>p.type===type)?`<button class="del" data-rmg="${esc(type)}" aria-label="Supprimer ce groupe">×</button>`:""}</div>`+
  S.postes.filter(p=>p.type===type).map(p=>`<div class="set" data-id="${esc(p.id)}" style="--c:${esc(col(type))}">
   <div class="name"><label>Nom<input data-k="nom" value="${esc(p.nom)}"></label><button class="del" data-rm="${esc(p.id)}" aria-label="Supprimer ${esc(p.nom)}">×</button></div>
   <div class="duo"><label>Montant (Ar)<input data-k="montant" inputmode="numeric" value="${esc(fi(p.montant))}"></label><label>Fréquence<select data-k="freq">${opt(p.freq)}</select></label></div>
   <label>${libPay(type)}<select data-k="pay">${payOpt(pPay(p))}</select></label>
   <div class="eq">= ${ar(mensuel(p))} par mois · ${esc(pPay(p))}</div>
   ${type==="Épargne"?`<div class="duo"><label>Objectif (Ar)<input data-k="objectif" inputmode="numeric" value="${esc(fi(p.objectif||0))}"></label><label>% du surplus<input data-k="part" inputmode="numeric" value="${esc(fi(p.part||0))}"></label></div>
   <label>Déjà épargné avant l'app (Ar)<input data-k="depart" inputmode="numeric" value="${esc(fi(p.depart||0))}"></label>`:""}</div>`).join("")+
  `<div class="duo"><button class="btn ghost sm" data-new="${esc(type)}" aria-label="Ajouter ${type==="Épargne"?"une poche":"un poste"}">+ Ajouter</button><button class="btn sm" data-savecfg="${esc(type)}">Enregistrer</button></div>`)).join("");
 const sheet=L.sheetId?`<a class="btn ghost" href="https://docs.google.com/spreadsheets/d/${esc(L.sheetId)}/edit" target="_blank" rel="noopener">Ouvrir mon Google Sheets</a>`:"";
 const drive=!CLIENT_ID?`<p class="mute">L'app n'est pas encore reliée à Google (réglage <code>clientId</code> vide dans config.js) : tes données restent sur ce téléphone.</p>`
  :L.email?`<p class="mute">Connecté à <b>${esc(L.email)}</b>. Tout est recopié dans le Google Sheets « ${esc(SHEET_NAME)} » de ton Drive dès qu'il y a du réseau.</p>${sheet}<button class="btn ghost" data-sync="1">Sauvegarder maintenant</button><button class="btn ghost" id="logout">Se déconnecter de Google</button>`
  :`<p class="mute">Relie l'app à ton Google Drive pour sauvegarder tes données et les retrouver sur un autre appareil.</p><button class="btn" data-login="1">Connecter Google Drive</button>`;
 return`<h1>Mon budget prévu</h1>
 <div class="alloc">Reste à allouer : <b class="${reste!==0?"warn":""}">${ar(reste)}</b><div class="mute">${reste===0?"Chaque Ar a sa place.":reste>0?"Ajoute-le à une poche d'épargne pour que chaque Ar ait sa place.":"Ton budget prévu dépasse tes revenus : réduis les variables."}</div>
 ${parts!==100?`<div class="warn" style="margin-top:6px">Les % du surplus font ${parts} % au lieu de 100 %.</div>`:""}</div>
 <div class="alloc"><b>Reste prévu par compte</b>${PAY.map(k=>{const x=pp[k],r=x.e-x.s;return`<div style="display:flex;justify-content:space-between;gap:10px;margin-top:8px"><span><span class="sw" style="background:${PAYC[k]}"></span>${k}</span><b class="${r<0?"warn":""}" style="white-space:nowrap">${r<0?"−":""}${ar(Math.abs(r))}</b></div><div class="mute" style="font-size:13px">entrées ${ar(x.e)} · sorties ${ar(x.s)} (${PAYTXT[k]})</div>`}).join("")}<div class="mute" style="margin-top:8px">Par mois. Un reste négatif veut dire qu'il faudra y transférer de l'argent depuis un autre compte. Choisis le compte de chaque poste juste en dessous.</div></div>
 ${grp}<button class="btn" id="savecfg">Enregistrer mon budget</button>
 ${sec("r:add",`<span class="sw" style="background:var(--ink)"></span>Ajouter une catégorie`,"",form)}
 ${sec("r:data",`<span class="sw" style="background:var(--mute)"></span>Mes données`,L.email?"Drive":"",`${drive}<button class="btn ghost" id="cp">Copier les lignes (format Journal Excel)</button>`)}`;
}

/* ================= rendu et actions ================= */
let view="accueil";
function render(){
 if(!S.ready)return;
 if(view==="reglages"){readSettings();readAdd()}
 const scroll=view==="saisir"?null:window.scrollY;
 const keep=view==="saisir"?{m:document.getElementById("mt")?.value,d:document.getElementById("dt")?.value,n:document.getElementById("nt")?.value}:null;
 if(keep&&keep.m!==undefined){S.form.montant=keep.m;S.form.date=keep.d;S.form.note=keep.n}
 if(S.perEdit&&document.getElementById("pd"))S.perForm={d:document.getElementById("pd").value,f:document.getElementById("pf").value};
 const body=({accueil:vAccueil,saisir:vSaisir,historique:vHisto,epargne:vEpargne,reglages:vReglages}[view]||vAccueil)();
 app.innerHTML=syncHTML().replace('<div class="sync','<div id="sync" class="sync')+body;
 document.querySelectorAll("nav a").forEach(a=>{const on=a.dataset.v===view;a.classList.toggle("on",on);on?a.setAttribute("aria-current","page"):a.removeAttribute("aria-current")});
 if(scroll!==null)window.scrollTo(0,scroll);
}
function route(){const h=location.hash.slice(1);view=["accueil","saisir","historique","epargne","reglages"].includes(h)?h:"accueil";if(view==="saisir"&&!S.form.date)S.form.date=today();render();if(view==="saisir")setTimeout(()=>document.getElementById("mt")?.focus(),50)}
let tt;function toast(msg,undo){document.querySelector(".toast")?.remove();clearTimeout(tt);const d=document.createElement("div");d.className="toast";d.setAttribute("role","status");const s=document.createElement("span");s.textContent=msg;d.append(s);if(undo){const b=document.createElement("button");b.textContent="Annuler";b.onclick=()=>{d.remove();undo()};d.append(b)}document.body.append(d);tt=setTimeout(()=>d.remove(),5000)}
async function addTx(posteId,montant,date,note,pay){const p=P(posteId);const t={id:uid(),date,mois:moisDe(date),poste:posteId,type:p.type,montant,note:note||"",ts:Date.now()};t.pay=PAY.includes(pay)?pay:pPay(p);await store.add(t);return t}
function readAdd(){const v=id=>document.getElementById(id)?.value;const A=S.add;if(!document.getElementById("a-nom"))return;A.nom=v("a-nom");A.type=v("a-type");A.montant=v("a-mt");A.freq=v("a-fq");A.grp=v("a-grp")??A.grp;A.objectif=v("a-obj")??A.objectif;A.part=v("a-part")??A.part;A.pay=v("a-pay")??A.pay}
function readSettings(){document.querySelectorAll(".set").forEach(el=>{const p=P(el.dataset.id);if(!p)return;el.querySelectorAll("[data-k]").forEach(i=>{const k=i.dataset.k;p[k]=k==="nom"||k==="freq"||k==="pay"?i.value:parseAr(i.value)})})}
const cfgNow=()=>({postes:S.postes,groupes:S.groupes,couleurs:S.couleurs,periodes:S.periodes,soldes:S.soldes});
function csv(){const all=[...L.tx].sort((a,b)=>a.date.localeCompare(b.date));
 return"Date\tPoste\tDescription\tMontant\n"+all.map(t=>{const[y,m,d]=t.date.split("-");return[`${d}/${m}/${y}`,(isTr(t)?`${t.pay} → ${t.vers}`:P(t.poste)?.nom||"Poste supprimé"),(t.note||"").replace(/\s+/g," "),t.montant].join("\t")}).join("\n")}

app.addEventListener("click",async e=>{
 const el=e.target.closest("button");if(!el)return;
 if(el.id==="save"||el.id==="savecfg"||el.dataset.savecfg||el.id==="addok")relogIfNeeded();
 if(el.dataset.login){connect(!L.email);return}
 if(el.dataset.sync){if(!tokenOk()&&L.email){connect(false);return}sync();return}
 if(el.id==="logout"){logout();return}
 if(el.dataset.m){shiftMois(+el.dataset.m);return}
 if(el.dataset.y){shiftAn(+el.dataset.y);return}
 if(el.dataset.vue){S.vue=el.dataset.vue;render();window.scrollTo(0,0);return}
 if(el.dataset.goto){S.mois=el.dataset.goto;S.vue="mois";store.emit();window.scrollTo(0,0);return}
 if(el.dataset.add){const p=P(el.dataset.add);S.form={type:isDep(p.type)?"Dépense":p.type,poste:p.id,pay:pPay(p),date:today()};location.hash="saisir";return}
 if(el.dataset.t){S.form.type=el.dataset.t;S.form.poste=null;S.form.pay=null;render();return}
 if(el.dataset.p){S.form.poste=el.dataset.p;S.form.pay=pPay(P(el.dataset.p));render();return}
 if(el.dataset.pay){S.form.pay=el.dataset.pay;render();return}
 if(el.id==="save"){e.preventDefault();const m=parseAr(document.getElementById("mt").value),d=document.getElementById("dt").value||today(),n=document.getElementById("nt").value.trim();
  if(m<=0){toast("Saisis un montant positif.");return}
  el.disabled=true;const t=await addTx(S.form.poste,m,d,n,S.form.pay||(S.form.type==="Dépense"?"Espèces":"Banque"));S.form={type:S.form.type,poste:null,date:today()};if(t.mois!==S.mois){S.mois=t.mois;store.emit()}location.hash="accueil";toast(`${ar(m)} noté : ${P(t.poste).nom}`,()=>store.del(t.id));return}
 if(el.dataset.per){S.perEdit=true;S.perForm=null;render();return}
 if(el.dataset.perno){S.perEdit=false;S.perForm=null;render();return}
 if(el.dataset.perdel){const m=S.mois,old=S.periodes[m];delete S.periodes[m];S.perEdit=false;S.perForm=null;await store.saveConfig(cfgNow());store.emit();
  toast(`${moisLabel(m)} : retour au mois calendaire`,async()=>{S.periodes[m]=old;await store.saveConfig(cfgNow());store.emit()});return}
 if(el.id==="persave"){relogIfNeeded();savePeriode();return}
 if(el.id==="debl"){ouvrirDeblocage();return}
 if(el.dataset.epv){S.epv=el.dataset.epv;render();window.scrollTo(0,0);return}
 if(el.id==="ivnew"){ouvrirPlacement();return}
 if(el.dataset.ived){ouvrirPlacement(el.dataset.ived);return}
 if(el.dataset.iop){ouvrirOpInvest(el.dataset.iop,el.dataset.iv);return}
 if(el.id==="point"){ouvrirPoint();return}
 if(el.id==="transf"){ouvrirTransfert();return}
 if(el.dataset.edit){ouvrirEdition(el.dataset.edit);return}
 if(el.dataset.del){const t=L.tx.find(x=>x.id===el.dataset.del);if(!t)return;await store.del(t.id);toast("Ligne supprimée",()=>store.add({...t,id:uid(),ts:Date.now()}));return}
 if(el.id==="virer"){const b=bilan(),ps=poches();if(b.reste<=0)return;
  const pr=periode(S.mois),tj=today(),d=tj<pr.d?pr.d:tj>pr.f?pr.f:tj;
  const sh=document.createElement("div");sh.className="sheet";sh.innerHTML=`<div class="p" role="dialog" aria-label="Virer le surplus"><h2 style="margin-top:0">Virer ${ar(b.reste)} sur l'épargne</h2>${ps.map(p=>`<div class="tx nodel"><span>${esc(p.nom)}</span><b class="m">${ar(Math.round(b.reste*(+p.part||0)/100))}</b></div>`).join("")}<p class="mute">Fais d'abord les virements, puis confirme : ils seront notés au ${esc(d.split("-").reverse().join("/"))}.</p><button class="btn" data-ok>C'est fait, je confirme</button><button class="btn ghost" data-no>Pas encore</button></div>`;
  document.body.append(sh);sh.addEventListener("click",async ev=>{if(ev.target===sh||ev.target.closest("[data-no]"))sh.remove();if(ev.target.closest("[data-ok]")){relogIfNeeded();sh.remove();let left=b.reste;for(const[i,p]of ps.entries()){const v=i===ps.length-1?left:Math.round(b.reste*(+p.part||0)/100);left-=v;if(v>0)await addTx(p.id,v,d,"Surplus du mois")}toast("Surplus versé sur tes poches")}});return}
 if(el.dataset.rm){readSettings();readAdd();const p=P(el.dataset.rm);S.postes=S.postes.filter(x=>x.id!==p.id);render();toast(`« ${p.nom} » retiré (enregistre pour valider)`,()=>{S.postes.push(p);render()});return}
 if(el.dataset.new){readSettings();readAdd();const t=el.dataset.new;S.postes.push({id:"p"+uid(),type:t,nom:t==="Épargne"?"Nouvelle poche":"Nouveau poste",montant:0,freq:"mois",...(t==="Épargne"?{objectif:0,depart:0,part:0}:{})});render();return}
 if(el.id==="addok"){readSettings();readAdd();const A=S.add,nom=(A.nom||"").trim();let type=A.type;
  if(!nom){toast("Donne un nom à la catégorie.");return}
  if(type==="__new"){const g=(A.grp||"").trim();if(!g||["Revenu","Épargne"].includes(g)){toast("Donne un nom au nouveau groupe.");return}if(!S.groupes.includes(g)){S.groupes.push(g);if(!S.couleurs[g])S.couleurs[g]=PAL[(S.groupes.length-3+PAL.length)%PAL.length]}type=g}
  S.postes.push({id:"p"+uid(),type,nom,montant:parseAr(A.montant),freq:A.freq||"mois",pay:PAY.includes(A.pay)?A.pay:undefined,...(type==="Épargne"?{objectif:parseAr(A.objectif),depart:0,part:parseAr(A.part)}:{})});
  S.add={type,freq:"mois"};await store.saveConfig(cfgNow());toast(`« ${nom} » ajouté`);render();return}
 if(el.dataset.rmg){readSettings();S.groupes=S.groupes.filter(g=>g!==el.dataset.rmg);render();toast("Groupe retiré (enregistre pour valider)");return}
 if(el.id==="savecfg"||el.dataset.savecfg){readSettings();await store.saveConfig(cfgNow());toast(el.dataset.savecfg?`${lab(el.dataset.savecfg)} : enregistré`:"Budget enregistré");render();return}
 if(el.id==="cp"){try{await navigator.clipboard.writeText(csv());toast("Lignes copiées : colle-les dans le Journal Excel")}catch(err){toast("Copie impossible sur cet appareil.")}return}
});
app.addEventListener("submit",e=>e.preventDefault());
app.addEventListener("toggle",e=>{const d=e.target;if(!d.dataset||!d.dataset.sec)return;OUV[d.dataset.sec]=d.open;try{localStorage.setItem("ouvert",JSON.stringify(OUV))}catch(x){}},true);
// formatage en direct des montants pendant la saisie, sans faire sauter le curseur
function fmtInput(e){const i=e.target;if(!i.matches||!i.matches("input[inputmode=numeric]"))return;
 const pos=i.selectionStart??i.value.length,avant=i.value.slice(0,pos).replace(/\D/g,"").length,v=fi(i.value);if(v===i.value)return;
 i.value=v;let n=0,k=0;while(k<v.length&&n<avant){if(/\d/.test(v[k]))n++;k++}try{i.setSelectionRange(k,k)}catch(err){}}
app.addEventListener("input",fmtInput);

/* ---- période de paie : enregistrement ---- */
async function savePeriode(){
 const m=S.mois,d=document.getElementById("pd").value,f=document.getElementById("pf").value;
 if(!d||!f){toast("Choisis les deux dates.");return}
 if(f<d){toast("La fin doit être après le début.");return}
 if(addJ(d,62)<f){toast("Période trop longue (2 mois maximum).");return}
 const P2={...S.periodes,[m]:{d,f}},msg=[];
 // les mois voisins déjà datés se recollent automatiquement (pas de trou, pas de chevauchement)
 const mp=moisDec(m,-1),mn=moisDec(m,1);
 if(P2[mp]&&P2[mp].f!==addJ(d,-1)){P2[mp]={...P2[mp],f:addJ(d,-1)};msg.push(`${MOIS[+mp.slice(5)-1]} finit le ${fd(P2[mp].f)}`)}
 if(P2[mn]&&P2[mn].d!==addJ(f,1)){P2[mn]={...P2[mn],d:addJ(f,1)};msg.push(`${MOIS[+mn.slice(5)-1]} commence le ${fd(P2[mn].d)}`)}
 for(const k of[mp,mn])if(P2[k]&&P2[k].f<P2[k].d){toast(`Ces dates écraseraient toute la période de ${moisLabel(k)}.`);return}
 const autre=Object.entries(P2).find(([k,p])=>k!==m&&k!==mp&&k!==mn&&p.d<=f&&p.f>=d);
 if(autre){toast(`Ces dates chevauchent la période de ${moisLabel(autre[0])}.`);return}
 S.periodes=P2;S.perEdit=false;S.perForm=null;
 await store.saveConfig(cfgNow());store.emit();
 toast(`${moisLabel(m)} : du ${fd(d)} au ${fd(f)}${msg.length?" · "+msg.join(", "):""}`);
}

/* ---- faire le point : soldes de début et en main, par compte ---- */
function ouvrirPoint(){
 const m=S.mois,so=soldesMois(m),o=comptes(bilan()),pr=periode(m);
 const sh=document.createElement("div");sh.className="sheet";
 sh.innerHTML=`<div class="p" role="dialog" aria-modal="true" aria-label="Ce que j'ai en main">
 <h2 style="margin-top:0">Ce que j'ai en main</h2>
 <p class="mute" style="margin-top:-4px">${esc(moisLabel(m))} · du ${esc(fd(pr.d))} au ${esc(fd(pr.f))}<br>Compte tes espèces, regarde ton solde MVola et banque. Laisse vide ce que tu ne sais pas.</p>
 ${PAY.map(k=>{const d=so.d[k],f=so.f[k],calc=(d||0)+o[k].reel;return`<div class="set" style="--c:${PAYC[k]}"><b style="display:block;margin-top:8px">${k}</b>
  <div class="duo"><label>Au début de la période<input data-sd="${k}" inputmode="numeric" value="${d===undefined?"":esc(fi(Math.abs(d)))}" placeholder="0"></label><label>En main maintenant<input data-sf="${k}" inputmode="numeric" value="${f===undefined?"":esc(fi(Math.abs(f)))}" placeholder="à saisir"></label></div>
  <div class="eq">${so.src[k]==="reporté"?"Début reporté du mois précédent · ":""}l'app calcule ${(calc<0?"−":"")+ar(Math.abs(calc))}</div></div>`}).join("")}
 <p class="mute">Si ton épargne est sur le même compte que ton argent courant, ne compte que la partie hors épargne.</p>
 <button class="btn" data-ok>Enregistrer</button><button class="btn ghost" data-no>Annuler</button></div>`;
 document.body.append(sh);sh.addEventListener("input",fmtInput);
 sh.addEventListener("click",async ev=>{
  if(ev.target===sh||ev.target.closest("[data-no]")){sh.remove();return}
  if(!ev.target.closest("[data-ok]"))return;
  const n={d:{},f:{}};
  sh.querySelectorAll("[data-sd]").forEach(i=>{if(i.value.trim()!==""&&!(so.src[i.dataset.sd]==="reporté"&&parseAr(i.value)===so.d[i.dataset.sd]))n.d[i.dataset.sd]=parseAr(i.value)});
  sh.querySelectorAll("[data-sf]").forEach(i=>{if(i.value.trim()!=="")n.f[i.dataset.sf]=parseAr(i.value)});
  relogIfNeeded();sh.remove();const old=S.soldes[m];
  S.soldes={...S.soldes,[m]:n};if(!Object.keys(n.d).length&&!Object.keys(n.f).length)delete S.soldes[m];
  await store.saveConfig(cfgNow());store.emit();
  toast("Soldes enregistrés",async()=>{S.soldes={...S.soldes};if(old)S.soldes[m]=old;else delete S.soldes[m];await store.saveConfig(cfgNow());store.emit()});
 });
}
// retrait, dépôt, transfert entre Banque, MVola et Espèces : ne change pas le budget, seulement où est l'argent
function ouvrirTransfert(t0){
 const sh=document.createElement("div");sh.className="sheet";
 const F={de:t0?t0.pay:"Banque",vers:t0?t0.vers:"Espèces"};
 const draw=()=>{const keep=id=>sh.querySelector("#"+id)?.value;const mt=keep("tr-m")??(t0?fi(t0.montant):""),dt=keep("tr-d")||(t0?t0.date:today()),nt=keep("tr-n")??(t0?t0.note||"":"");
  const seg=(k,v)=>`<div class="seg" style="margin-top:6px">${PAY.map(x=>`<button type="button" data-${k}="${x}" class="${v===x?"on":""}" aria-pressed="${v===x}"${k==="vers"&&x===F.de?" disabled":""}>${x}</button>`).join("")}</div>`;
  sh.innerHTML=`<div class="p" role="dialog" aria-modal="true" aria-label="Retrait ou transfert">
  <h2 style="margin-top:0">${t0?"Modifier le transfert":"Retrait / transfert"}</h2>
  <p class="mute" style="margin-top:-4px">L'argent change de compte sans être dépensé : retrait au guichet, dépôt, envoi banque → MVola… Les frais se notent à part, en dépense.</p>
  <label class="f">Montant (Ar)<input id="tr-m" class="amount" inputmode="numeric" autocomplete="off" placeholder="0" value="${esc(mt)}"></label>
  <div class="grp" style="font-weight:700;color:var(--ink)">De</div>${seg("de",F.de)}
  <div class="grp" style="font-weight:700;color:var(--ink)">Vers</div>${seg("vers",F.vers)}
  <label class="f">Date<input id="tr-d" type="date" value="${esc(dt)}"></label>
  <label class="f">Note (facultatif)<input id="tr-n" value="${esc(nt)}" placeholder="ex. retrait distributeur"></label>
  <button class="btn" data-ok>Enregistrer</button>${t0?`<div class="duo"><button class="btn ghost sm" data-rm>Supprimer</button><button class="btn ghost sm" data-no>Annuler</button></div>`:`<button class="btn ghost" data-no>Annuler</button>`}</div>`};
 draw();document.body.append(sh);sh.addEventListener("input",fmtInput);
 sh.addEventListener("click",async ev=>{
  if(ev.target===sh||ev.target.closest("[data-no]")){sh.remove();return}
  const b1=ev.target.closest("[data-de]"),b2=ev.target.closest("[data-vers]");
  if(b1){F.de=b1.dataset.de;if(F.vers===F.de)F.vers=PAY.find(x=>x!==F.de);draw();return}
  if(b2){F.vers=b2.dataset.vers;draw();return}
  if(t0&&ev.target.closest("[data-rm]")){sh.remove();await store.del(t0.id);toast("Transfert supprimé",()=>store.add({...t0,id:uid(),ts:Date.now()}));return}
  if(!ev.target.closest("[data-ok]"))return;
  const m=parseAr(sh.querySelector("#tr-m").value),d=sh.querySelector("#tr-d").value||today(),n=sh.querySelector("#tr-n").value.trim();
  if(m<=0){toast("Saisis un montant positif.");return}
  relogIfNeeded();sh.remove();
  const t={...(t0||{id:uid(),ts:Date.now()}),date:d,mois:moisDe(d),poste:"",type:"Transfert",montant:m,pay:F.de,vers:F.vers,note:n};
  if(t0){t.u=Date.now();await store.upd(t);toast("Transfert modifié",()=>store.upd({...t0,u:Date.now()}))}
  else{await store.add(t);toast(`${ar(m)} : ${F.de} → ${F.vers}`,()=>store.del(t.id))}
 });
}
/* ---- modifier une ligne du journal ---- */
function ouvrirEdition(id){
 const o=L.tx.find(x=>x.id===id);if(!o)return;
 if(isTr(o))return ouvrirTransfert(o);
 const db=o.type==="Déblocage",iv=isInv(o),po=P(o.poste);
 const fam=db||iv?[]:S.postes.filter(p=>isDep(o.type)?S.groupes.includes(p.type):p.type===o.type);
 let pay=payDe(o);
 const titre=db?"le déblocage":iv?"l'opération ("+INVL[o.type].toLowerCase()+")":o.type==="Revenu"?"le revenu":o.type==="Épargne"?"le versement":"la dépense";
 const sh=document.createElement("div");sh.className="sheet";
 const payH=()=>`<div class="grp" style="font-weight:700;color:var(--ink)">${libPay(o.type)}${db||iv?" <span class=\"mute\" style=\"font-weight:400\">(si l'argent passe par le budget du mois)</span>":""}</div><div class="seg" style="margin-top:6px">${PAY.map(k=>`<button type="button" data-cp="${k}" class="${pay===k?"on":""}" aria-pressed="${pay===k}">${k}</button>`).join("")}</div>`;
 sh.innerHTML=`<div class="p" role="dialog" aria-modal="true" aria-label="Modifier ${esc(titre)}">
 <h2 style="margin-top:0">Modifier ${esc(titre)}</h2>
 <p class="mute" style="margin-top:-4px">${esc(po?po.nom:"Poste supprimé")} · noté le ${esc(fd(o.date,true))}</p>
 <label class="f">Montant (Ar)<input id="ed-m" class="amount" inputmode="numeric" autocomplete="off" value="${esc(fi(o.montant))}"></label>
 ${fam.length?`<label class="f">Poste<select id="ed-p">${(isDep(o.type)?S.groupes:[o.type]).map(g=>{const l=fam.filter(p=>p.type===g);return l.length?`<optgroup label="${esc(lab(g))}">${l.map(p=>`<option value="${esc(p.id)}"${p.id===o.poste?" selected":""}>${esc(p.nom)}</option>`).join("")}</optgroup>`:""}).join("")}</select></label>`:""}
 ${iv?`<label class="f">${o.type==="Investir"?"L'argent vient de":"L'argent va vers"}<select id="ed-s"><option value="">Budget du mois</option>${poches().map(q=>`<option value="${esc(q.id)}"${q.id===o.ep?" selected":""}>Poche « ${esc(q.nom)} »</option>`).join("")}</select></label>`:""}
 ${db?`<label class="chk"><input type="checkbox" id="ed-b"${o.hors?"":" checked"}><span>Compter cet argent dans le reste du mois</span></label>`:""}
 <div id="ed-c">${payH()}</div>
 <label class="f">Date<input id="ed-d" type="date" value="${esc(o.date)}"></label>
 <label class="f">Note${db&&o.motif!=="Objectif atteint"?"":" (facultatif)"}<input id="ed-n" value="${esc(o.note||"")}"></label>
 <button class="btn" data-ok>Enregistrer les modifications</button>
 <div class="duo"><button class="btn ghost sm" data-rm>Supprimer</button><button class="btn ghost sm" data-no>Annuler</button></div></div>`;
 document.body.append(sh);sh.addEventListener("input",fmtInput);
 sh.addEventListener("change",e=>{if(e.target.id==="ed-p"&&!o.pay){pay=pPay(P(e.target.value));sh.querySelector("#ed-c").innerHTML=payH()}});
 sh.addEventListener("click",async ev=>{
  if(ev.target===sh||ev.target.closest("[data-no]")){sh.remove();return}
  const cb=ev.target.closest("[data-cp]");if(cb){pay=cb.dataset.cp;sh.querySelector("#ed-c").innerHTML=payH();return}
  if(ev.target.closest("[data-rm]")){sh.remove();await store.del(o.id);toast("Ligne supprimée",()=>store.add({...o,id:uid(),ts:Date.now()}));return}
  if(!ev.target.closest("[data-ok]"))return;
  const v=k=>sh.querySelector(k)?.value,m=parseAr(v("#ed-m")),d=v("#ed-d")||o.date,n=v("#ed-n").trim();
  if(m<=0){toast("Saisis un montant positif.");return}
  const t={...o,montant:m,date:d,mois:moisDe(d),note:n,pay,u:Date.now()};
  if(fam.length){t.poste=v("#ed-p");t.type=P(t.poste).type}
  if(db){t.hors=!sh.querySelector("#ed-b").checked;const dispo=solde(po)+(+o.montant||0);
   if(m>dispo){toast(`Il n'y a que ${ar(dispo)} sur « ${po.nom} ».`);return}
   if(o.motif!=="Objectif atteint"&&!n){toast("Précise le motif du déblocage.");return}}
  if(iv){t.ep=v("#ed-s");
   if(t.type==="Investir"&&t.ep){const q=P(t.ep),dispo=solde(q)+(o.ep===t.ep?+o.montant||0:0);if(m>dispo){toast(`Il n'y a que ${ar(dispo)} sur « ${q.nom} ».`);return}}
   if(t.type==="Retour"&&po){const dispo=invest(po).encours+(+o.montant||0);if(m>dispo){toast(`Seulement ${ar(dispo)} de capital placé : note le surplus en bénéfice.`);return}}}
  relogIfNeeded();sh.remove();await store.upd(t);
  toast(t.mois!==o.mois?`Modifié · déplacé en ${moisLabel(t.mois)}`:"Ligne modifiée",()=>store.upd({...o,u:Date.now()}));
 });
}
/* ---- déblocage de fonds d'épargne (exception) ---- */
function ouvrirDeblocage(){
 const ps=poches().filter(p=>solde(p)>0);if(!ps.length)return;
 const F={poste:ps[0].id,motif:null};
 const sh=document.createElement("div");sh.className="sheet";
 const draw=()=>{
  const p=P(F.poste),s=solde(p),o=+p.objectif||0;
  const keep=id=>sh.querySelector("#"+id)?.value;
  const mt=keep("db-m")??"",nt=keep("db-n")??"",dt=keep("db-d")||today(),chk=sh.querySelector("#db-b"),cp=keep("db-c")||"Banque";
  const compte=chk?chk.checked:false;
  sh.innerHTML=`<div class="p" role="dialog" aria-modal="true" aria-label="Débloquer des fonds">
  <h2 style="margin-top:0">Débloquer des fonds</h2>
  <p class="mute" style="margin-top:-4px">Une exception : l'argent sort de la poche et le déblocage reste noté avec son motif.</p>
  <label class="f">Poche<select id="db-p">${ps.map(x=>`<option value="${esc(x.id)}"${x.id===F.poste?" selected":""}>${esc(x.nom)} · ${ar(solde(x))}</option>`).join("")}</select></label>
  <label class="f">Montant à débloquer (Ar)<input id="db-m" class="amount" inputmode="numeric" autocomplete="off" placeholder="0" value="${esc(mt)}"></label>
  <div class="mute" style="margin-top:4px">Disponible : ${ar(s)}${F.motif==="Objectif atteint"&&o&&s<o?` · <span class="warn">objectif pas encore atteint (${Math.round(s/o*100)} %)</span>`:""}</div>
  <div class="grp" style="font-weight:700;color:var(--ink)">Motif</div>
  <div class="chips">${MOTIFS.map(k=>`<button type="button" class="chip${F.motif===k?" on":""}" style="--c:#e07b00" data-motif="${esc(k)}" aria-pressed="${F.motif===k}">${esc(k)}</button>`).join("")}</div>
  <label class="f">${F.motif==="Objectif atteint"?"Précision (facultatif)":"Précise le motif (obligatoire)"}<input id="db-n" value="${esc(nt)}" placeholder="${F.motif==="Urgence"?"ex. hospitalisation, réparation…":"ex. achat de l'ordinateur"}"></label>
  <label class="chk"><input type="checkbox" id="db-b"${compte?" checked":""}><span>Compter cet argent dans le reste du mois<small class="mute">Coche s'il sert à payer des dépenses que tu notes dans l'app (ex. urgence notée en imprévu). Décoche pour un achat hors budget.</small></span></label>
  <label class="f">Versé sur (si compté dans le mois)<select id="db-c">${PAY.map(k=>`<option${k===cp?" selected":""}>${k}</option>`).join("")}</select></label>
  <label class="f">Date<input id="db-d" type="date" value="${esc(dt)}"></label>
  <button class="btn" data-ok>Confirmer le déblocage</button><button class="btn ghost" data-no>Annuler</button></div>`;
 };
 draw();document.body.append(sh);
 sh.addEventListener("input",fmtInput);
 sh.addEventListener("change",e=>{if(e.target.id==="db-p"){F.poste=e.target.value;draw()}});
 sh.addEventListener("click",async ev=>{
  if(ev.target===sh||ev.target.closest("[data-no]")){sh.remove();return}
  const mb=ev.target.closest("[data-motif]");
  if(mb){F.motif=mb.dataset.motif;draw();const c=sh.querySelector("#db-b");c.checked=F.motif==="Urgence";return}
  if(!ev.target.closest("[data-ok]"))return;
  const p=P(F.poste),m=parseAr(sh.querySelector("#db-m").value),n=sh.querySelector("#db-n").value.trim(),d=sh.querySelector("#db-d").value||today(),compte=sh.querySelector("#db-b").checked;
  if(m<=0){toast("Saisis le montant à débloquer.");return}
  if(m>solde(p)){toast(`Il n'y a que ${ar(solde(p))} sur « ${p.nom} ».`);return}
  if(!F.motif){toast("Choisis le motif du déblocage.");return}
  if(F.motif!=="Objectif atteint"&&!n){toast("Précise le motif : c'est ce qui en fait une exception.");return}
  relogIfNeeded();sh.remove();
  const t={id:uid(),date:d,mois:moisDe(d),poste:p.id,type:"Déblocage",montant:m,motif:F.motif,hors:!compte,note:n,pay:sh.querySelector("#db-c").value,ts:Date.now()};
  await store.add(t);toast(`${ar(m)} débloqué de « ${p.nom} »`,()=>store.del(t.id));
 });
}
app.addEventListener("change",e=>{if(e.target.matches(".set select")||e.target.id==="a-type"||e.target.id==="a-fq"){readSettings();readAdd();if(e.target.id==="a-type")S.add.pay=null;render()}if(e.target.dataset.col){readSettings();readAdd();S.couleurs={...S.couleurs,[e.target.dataset.col]:e.target.value};render();toast("Couleur changée (enregistre pour la garder)")}});
window.addEventListener("hashchange",route);
route();boot();
}
