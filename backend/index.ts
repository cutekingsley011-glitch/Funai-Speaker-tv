import crypto from 'crypto';
import {router,json,error,db,storage,notifications,secrets,requireAuth} from '../lib/appdeploy/sdk.ts';
type Post={id?:string;title:string;excerpt:string;body?:string;category:string;author:string;time:string;likes:number;comments:number;views?:number;image?:string;imagePath?:string;featured?:boolean;published?:boolean;status?:string;scheduledAt?:number;createdAt?:number};type Poll={question:string;options:{label:string;votes:number}[];active?:boolean};type Event={title:string;description:string;date:string;time:string;location:string;image?:string};
const posts:Post[]=[{title:'Welcome to FUNAI SPEAKER TV — your campus voice is here',excerpt:'A fresh digital home for news, gist, events and the everyday stories that matter to students.',body:'FUNAI SPEAKER TV is built to give FUNAI students and the wider community a clean place to follow campus news, share opinions and discover what is happening.',category:'News',author:'FSTV Desk',time:'Just now',likes:24,comments:6,views:120,featured:true,published:true},{title:'What students are talking about around campus today',excerpt:'Catch the latest conversations, announcements and moments making rounds across the FUNAI community.',category:'News',author:'FSTV Campus',time:'2h ago',likes:38,comments:11,views:240,published:true},{title:'Weekend gist: the campus moments you probably missed',excerpt:'From student hangouts to the little moments everybody is discussing, here is the gist.',category:'Gist',author:'FSTV Gist',time:'5h ago',likes:51,comments:14,views:380,published:true},{title:'Student voices: tell us what should change on campus',excerpt:'We are opening the floor. Share your opinion and join the conversation respectfully.',category:'Campus',author:'FSTV Desk',time:'Yesterday',likes:29,comments:9,views:190,published:true}];const polls:Poll[]=[{question:'What should FUNAI SPEAKER TV cover more?',options:[{label:'Campus news',votes:48},{label:'Student gist',votes:27},{label:'Events',votes:15},{label:'Interviews',votes:10}]}];const events:Event[]=[{title:'FUNAI Campus Community Meetup',description:'A starter event ready for the newsroom to replace with a real campus event.',date:'2026-08-29',time:'16:00',location:'FUNAI Campus'}];
async function seed(){if(!(await db.list('posts',{limit:1})).items.length)await db.add('posts',posts);if(!(await db.list('polls',{limit:1})).items.length)await db.add('polls',polls);if(!(await db.list('events',{limit:1})).items.length)await db.add('events',events)}
async function isPasswordValid(inputPassword: string): Promise<boolean> {
  const clean = String(inputPassword || '').trim().replace(/^["']|["']$/g, '');
  if (!clean) return false;

  const rawEnv = [
    process.env.FSTV_ADMIN_PASSWORD,
    process.env.ADMIN_PASSWORD,
    process.env.VITE_ADMIN_PASSWORD,
    process.env.PASSWORD,
    process.env.ADMIN_SECRET,
    process.env.ADMIN_KEY,
    process.env.ADMIN_PASS
  ].filter(Boolean).map(s => String(s).trim().replace(/^["']|["']$/g, ''));

  let secretPass: string | null = null;
  try {
    const v: any = await secrets.readSecret('FSTV_ADMIN_PASSWORD');
    secretPass = typeof v === 'string' ? v.trim() : (v?.value ?? v?.secret ?? null);
  } catch {}
  try {
    if (!secretPass) {
      const v2: any = await secrets.readSecret('ADMIN_PASSWORD');
      secretPass = typeof v2 === 'string' ? v2.trim() : (v2?.value ?? v2?.secret ?? null);
    }
  } catch {}

  const configuredSecrets = [...rawEnv];
  if (secretPass) configuredSecrets.push(secretPass.trim().replace(/^["']|["']$/g, ''));

  if (configuredSecrets.length > 0) {
    return configuredSecrets.some(s => s === clean);
  }

  return clean === 'Speaker6969';
}

function getAdminSigningKey(): string {
  return (
    process.env.FSTV_ADMIN_PASSWORD ||
    process.env.ADMIN_PASSWORD ||
    process.env.SESSION_SECRET ||
    'Speaker6969-fstv-secret-newsroom-key'
  ).trim();
}

function createSignedAdminToken(): string {
  const issued = Date.now();
  const expiresAt = issued + 30 * 24 * 60 * 60 * 1000; // 30 days
  const payload = `fstv-adm.${issued}.${expiresAt}`;
  const sig = crypto.createHmac('sha256', getAdminSigningKey()).update(payload).digest('hex').slice(0, 32);
  return `${payload}.${sig}`;
}

function verifySignedAdminToken(token?: string): boolean {
  if (!token) return false;
  const clean = String(token).trim().replace(/^["']|["']$/g, '');
  if (!clean.startsWith('fstv-adm.')) return false;
  const parts = clean.split('.');
  if (parts.length !== 4) return false;
  const [prefix, issuedStr, expiresStr, sig] = parts;
  const expiresAt = Number(expiresStr);
  if (!expiresAt || expiresAt < Date.now()) return false;
  const payload = `${prefix}.${issuedStr}.${expiresStr}`;
  const expectedSig = crypto.createHmac('sha256', getAdminSigningKey()).update(payload).digest('hex').slice(0, 32);
  return sig === expectedSig;
}

async function validAdmin(token?: string) {
  if (!token) return false;
  const clean = String(token).trim().replace(/^["']|["']$/g, '');
  if (!clean) return false;
  if (verifySignedAdminToken(clean)) return true;
  if (await isPasswordValid(clean)) return true;
  try {
    const r = await db.list('adminSessions', { limit: 1000 });
    const s = r.items.find((x: any) => x.token === clean || (x.token && String(x.token).trim() === clean)) as any;
    if (s && Number(s.expiresAt) > Date.now()) return true;
  } catch {}
  return false;
}

async function password() {
  return process.env.FSTV_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || 'Speaker6969';
}

async function adminSecurity(){
  const{items}=await db.list<any>('adminSecurity',{limit:1});
  if(items.length)return items[0];
  const[id]=await db.add('adminSecurity',[{createdAt:Date.now()}]);
  return{id}
}

async function memberSecurity(visitorKey:string){
  const key=String(visitorKey||'').trim();
  if(!key)return null;
  const{items}=await db.list<any>('memberSecurity',{limit:1,filter:{visitorKey:key}});
  if(items.length)return items[0];
  const[id]=await db.add('memberSecurity',[{visitorKey:key,adminFailedAttempts:0,banned:false,createdAt:Date.now(),updatedAt:Date.now()}]);
  return{id,visitorKey:key,adminFailedAttempts:0,banned:false}
}

const relativeTime=(createdAt?:number,fallback='Just now')=>{
  if(!createdAt)return fallback;
  const seconds=Math.max(0,Math.floor((Date.now()-Number(createdAt))/1000));
  if(seconds<60)return 'Just now';
  const minutes=Math.floor(seconds/60);
  if(minutes<60)return `${minutes}m ago`;
  const hours=Math.floor(minutes/60);
  if(hours<24)return `${hours}h ago`;
  const days=Math.floor(hours/24);
  if(days<7)return `${days}d ago`;
  const weeks=Math.floor(days/7);
  if(weeks<5)return `${weeks}w ago`;
  return new Date(createdAt).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'})
};

async function resolveImage(imagePath?:string,image?:string){
  if(imagePath){
    try{
      const[u]=await storage.url([imagePath]);
      if(u?.url)return u.url
    }catch{}
  }
  return image||''
}

async function audit(action:string,detail:string){
  await db.add('adminActivity',[{action,detail,time:Date.now()}])
}

async function syncPostBackup(post: any, action: 'add' | 'delete') {
  try {
    const fs = await import('fs');
    const path = await import('path');
    const bPath = path.resolve(process.cwd(), 'data-backup.json');
    if (fs.existsSync(bPath)) {
      const data = JSON.parse(fs.readFileSync(bPath, 'utf-8'));
      if (action === 'delete') {
        data.posts = (data.posts || []).filter((p: any) => String(p.id) !== String(post.id));
      } else {
        const remaining = (data.posts || []).filter((p: any) => String(p.id) !== String(post.id));
        data.posts = [{ ...post }, ...remaining];
      }
      fs.writeFileSync(bPath, JSON.stringify(data, null, 2));
    }
  } catch {}
}

async function adminGuard(c:any){
  const bToken=(c.body as any)?.token;
  const qToken=c.query?.token;
  const hToken=c.req?.headers?.['x-admin-token']||(c.req?.headers?.['authorization']?String(c.req.headers['authorization']).replace(/^Bearer\s+/i,''):'');
  const candidate = bToken || qToken || hToken;
  if(candidate && await validAdmin(candidate)) return true;
  return false;
}

export const handler=router({'GET /api/_healthcheck':[async()=>json({message:'Success'})],'GET /api/posts':[async()=>{await seed();const{items}=await db.list<Post>('posts',{limit:100});const now=Date.now();const visible=items.filter((p:any)=>p.published===true||(p.scheduledAt&&Number(p.scheduledAt)<=now));visible.sort((a:any,b:any)=>(Number(b.createdAt)||0)-(Number(a.createdAt)||0));const resolved=await Promise.all(visible.map(async(p:any)=>{const createdAt=Number(p.createdAt||0)||undefined;return {...p,createdAt,time:relativeTime(createdAt,p.time),image:await resolveImage(p.imagePath,p.image)}}));return json({posts:resolved})}],'GET /api/posts/image/:id':[async({params})=>{const[p]=await db.get<any>('posts',[params.id]);if(!p)return error('Story not found',404);const url=await resolveImage(p.imagePath,p.image);if(!url)return error('Story image not found',404);return json({url})}],'GET /api/breaking':[async()=>{await seed();const{items}=await db.list<Post>('posts',{limit:20,filter:{published:true,breaking:true}});return json({posts:items})}],'GET /api/polls':[async()=>{await seed();const{items}=await db.list<Poll>('polls',{limit:50});return json({polls:items.map(p=>{const total=p.options.reduce((s,o)=>s+o.votes,0);return {...p,options:p.options.map(o=>({...o,votes:total?Math.round(o.votes/total*100):0}))}})})}],'GET /api/events':[async()=>{await seed();const{items}=await db.list<Event>('events',{limit:50});return json({events:items})}], 'GET /api/branding':[async()=>{const{items}=await db.list<any>('site_branding',{limit:1});if(!items.length)return json({logoUrl:''});const[u]=await storage.url([items[0].logoPath]);return json({logoUrl:u?.url||''})}], 'GET /api/member/profile/:id':[async({params})=>{const[m]=await db.get<any>('members',[params.id]);if(!m)return error('Member not found',404);const{items}=await db.list<any>('comments',{limit:1000,filter:{name:m.name}});return json({member:{id:m.id,name:m.name,joinedAt:m.joinedAt,comments:items.length}})}],'GET /api/comments':[async({query})=>{if(!query.postId)return error('postId required',400);const{items}=await db.list('comments',{limit:100,filter:{postId:query.postId,status:'visible'}});const seen=new Set<string>();const clean=items.filter((c:any)=>{const id=String(c.id||'');if(!id||seen.has(id))return false;seen.add(id);return true});return json({comments:clean.map((c:any)=>({...c,time:relativeTime(Number(c.createdAt||0)||undefined,c.time)}))})}],'POST /api/comments':[async({body})=>{const b=body as any;if(!b.postId||!String(b.text||'').trim())return error('Comment text is required',400);const name=String(b.name||'').trim().slice(0,40)||'FUNAI Student';const text=String(b.text||'').trim().slice(0,500);const rec={postId:b.postId,name,text,time:'Just now',createdAt:Date.now(),likes:0,status:'visible'};const[id]=await db.add('comments',[rec]);const[p]=await db.get<Post>('posts',[b.postId]);if(p)await db.update('posts',[{id:b.postId,record:{...p,comments:(p.comments||0)+1}}]);return json({comment:{...rec,id}},201)}],'POST /api/reactions':[async({body})=>{const b=body as any;if(!b.postId)return error('Post ID required',400);const visitorKey=String(b.visitorKey||'v-'+Date.now()).trim();const q=await db.list('reactions',{limit:10,filter:{postId:b.postId,visitorKey,type:'like'}});if(q.items.length)return json({liked:true});await db.add('reactions',[{postId:b.postId,visitorKey,type:'like'}]);const[p]=await db.get<Post>('posts',[b.postId]);if(p)await db.update('posts',[{id:b.postId,record:{...p,likes:(p.likes||0)+1}}]);return json({liked:true},201)}],'POST /api/polls/vote':[async({body})=>{const b=body as any;const optionIndex=Number(b.optionIndex);const visitorKey=String(b.visitorKey||'v-'+Date.now()).trim();if(!b.pollId||!Number.isInteger(optionIndex)||optionIndex<0)return error('Invalid poll vote',400);const q=await db.list('pollVotes',{limit:10,filter:{pollId:b.pollId,visitorKey}});if(q.items.length)return error('You have already voted in this poll',409);let[p]=await db.get<Poll>('polls',[b.pollId]);if(!p){const{items}=await db.list<Poll>('polls',{limit:50});p=items.find((x:any)=>x.id===b.pollId)!}if(!p||p.active===false||optionIndex>=p.options.length)return error('Poll not found or inactive',404);await db.add('pollVotes',[{pollId:b.pollId,visitorKey,optionIndex}]);const opts=p.options.map((o,i)=>({...o,votes:i===optionIndex?o.votes+1:o.votes}));await db.update('polls',[{id:b.pollId,record:{...p,options:opts}}]);return json({voted:true,ok:true})}],'POST /api/analytics/view':[async({body})=>{const b=body as any;if(!b.visitorKey)return error('visitorKey required',400);await db.add('analytics',[{visitorKey:b.visitorKey,type:b.type||'site',postId:b.postId||'',time:Date.now()}]);if(b.postId){const[p]=await db.get<Post>('posts',[b.postId]);if(p)await db.update('posts',[{id:b.postId,record:{...p,views:(p.views||0)+1}}])}return json({ok:true})}],'POST /api/submissions':[async({body})=>{const b=body as any;const rawText=String(b.text||b.gist||b.content||'').trim();if(!rawText)return error('Write your gist before submitting',400);const name=String(b.name||'').trim().slice(0,60)||'Anonymous';const style=String(b.style||'hot').trim();const id='gist_'+Date.now()+'_'+Math.random().toString(36).slice(2,8);await db.add('submissions',[{id,title:rawText.slice(0,60)+(rawText.length>60?'...':''),text:rawText.slice(0,1500),name,anonymous:b.anonymous!==false,style,image:String(b.image||''),status:'pending',time:'Just now',createdAt:Date.now()}]);return json({submitted:true,id},201)}],'POST /api/members':[async({body})=>{const b=body as any;const name=String(b.name||'').trim().slice(0,60);let visitorKey=String(b.visitorKey||b.key||'').trim();if(!visitorKey){visitorKey='v-'+Date.now()+'-'+Math.random().toString(36).slice(2,10)}if(!name)return error('Member name is required',400);const existing=await db.list('members',{limit:20,filter:{visitorKey}});if(existing.items.length){const m=existing.items[0] as any;if(m.name!==name)await db.update('members',[{id:m.id,record:{...m,name,updatedAt:Date.now()}}]);return json({member:{...m,name},existing:true})}const joinedAt=Date.now();const[id]=await db.add('members',[{name,visitorKey,joinedAt,joinedDate:new Date(joinedAt).toISOString()}]);return json({member:{id,name,visitorKey,joinedAt},existing:false},201)}],'POST /api/upload':[async c=>{
  try{
    if(!await adminGuard(c))return error('Admin access required',403);
    const b=c.body as any;
    const allowed=['image/jpeg','image/png','image/webp'];
    let raw=String(b.data||'');
    if(raw.startsWith('data:')){
      const comma=raw.indexOf(',');
      if(comma!==-1)raw=raw.slice(comma+1);
    }
    const contentType=String(b.contentType||'image/jpeg');
    if(!raw||!allowed.includes(contentType))return error('Only JPG, PNG or WEBP images are allowed',400);
    if(raw.length>10*1024*1024)return error('Image is too large. Maximum size is 8MB',413);
    const ext=contentType==='image/png'?'png':contentType==='image/webp'?'webp':'jpg';
    const cleanName=String(b.filename||'image').replace(/\.[^/.]+$/,'').replace(/[^a-zA-Z0-9_-]/g,'-');
    const path=`uploads/${Date.now()}-${cleanName}.${ext}`;
    await storage.write([{path,content:raw,contentType}]);
    const[u]=await storage.url([path]);
    return json({url:u?.url||`/${path}`,path});
  }catch(err:any){
    console.error('Upload failed:',err);
    return error(err?.message||'Upload failed',500);
  }
}],'POST /api/admin/login':[async({body})=>{
  const b = body as any;
  const input = String(b.password || '').trim();
  const valid = await isPasswordValid(input);
  if (!valid) {
    await audit('Failed admin login', 'Incorrect password attempt');
    return error('Incorrect password. Please verify your admin password.', 401);
  }
  const token = createSignedAdminToken();
  try {
    await db.add('adminSessions', [{ token, createdAt: Date.now(), expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000 }]);
  } catch {}
  await audit('Admin login', 'Successful newsroom unlock');
  return json({ token, authenticated: true });
}],'GET /api/admin/verify':[async c=>{
  const bToken = (c.body as any)?.token;
  const qToken = c.query?.token;
  const hToken = (c.req?.headers?.['x-admin-token'] as string) || (c.req?.headers?.['authorization'] ? String(c.req.headers['authorization']).replace(/^Bearer\s+/i,'') : '');
  const candidate = bToken || qToken || hToken;
  return json({isAdmin: await validAdmin(candidate)});
}],'POST /api/admin/logout':[async c=>{
  const b=c.body as any;
  const token = b?.token || c.query?.token;
  if(token){
    try{
      const {items} = await db.list('adminSessions', {limit: 500});
      const match = items.find((x: any) => x.token === token);
      if(match?.id) await db.delete('adminSessions', [match.id]);
    }catch{}
  }
  return json({success:true});
}],'GET /api/admin/dashboard':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const[a,p,s,r,an,po,e,authors,newsletter,members,activities,categories]=await Promise.all([db.list('admins',{limit:100}),db.list<Post>('posts',{limit:100}),db.list('submissions',{limit:100,filter:{status:'pending'}}),db.list('reactions',{limit:1000}),db.list('analytics',{limit:1000}),db.list<Poll>('polls',{limit:50}),db.list<Event>('events',{limit:50}),db.list('authors',{limit:100}),db.list('newsletter',{limit:100}),db.list('members',{limit:1000}),db.list('adminActivity',{limit:100}),db.list('categories',{limit:100})]);const cm=await db.list('comments',{limit:1000,filter:{status:'visible'}});const resolvedPosts=await Promise.all(p.items.map(async(x:any)=>({...x,image:await resolveImage(x.imagePath,x.image)})));resolvedPosts.sort((a:any,b:any)=>(Number(b.createdAt)||0)-(Number(a.createdAt)||0));const publishedPosts=resolvedPosts.filter((x:any)=>x.published!==false);const totalViews=publishedPosts.reduce((n:any,x:any)=>n+(Number(x.views)||0),0);const totalLikes=publishedPosts.reduce((n:any,x:any)=>n+(Number(x.likes)||0),0);const orderedMembers=members.items.sort((a:any,b:any)=>Number(b.joinedAt||0)-Number(a.joinedAt||0));return json({stats:{visitors:new Set(an.items.map((x:any)=>x.visitorKey)).size,stories:publishedPosts.length,comments:cm.items.length,likes:totalLikes,views:totalViews,submissions:s.items.length,admins:a.items.length,members:orderedMembers.length},posts:resolvedPosts,submissions:s.items,comments:cm.items,authors:authors.items,newsletter:newsletter.items,polls:po.items,events:e.items,members:orderedMembers,activities:activities.items,categories:categories.items})}],'POST /api/admin/posts':[async c=>{
    try{
      if(!await adminGuard(c))return error('Admin access required',403);
      const b=c.body as any;
      const rawTitle=String(b.title||'').trim();
      const bodyText=String(b.body||'').trim();
      const rawExcerpt=String(b.excerpt||'').trim();
      const title = rawTitle || (bodyText ? bodyText.split('\n')[0].slice(0, 80) : '') || (rawExcerpt ? rawExcerpt.slice(0, 80) : 'Campus Update');
      if(!title && !bodyText) return error('Story headline or body is required',400);
      const excerpt = rawExcerpt || (bodyText ? bodyText.slice(0, 180) + (bodyText.length > 180 ? '...' : '') : title);
      const scheduledAt=b.workflow==='scheduled'&&b.scheduledAt?Number(b.scheduledAt):undefined;
      const createdAt=Date.now();
      let image=String(b.image||'');
      let imagePath=String(b.imagePath||'');
      if(image.startsWith('data:image/')){
        try{
          const comma=image.indexOf(',');
          const meta=image.slice(0,comma);
          const raw=image.slice(comma+1);
          const contentType=meta.includes('png')?'image/png':meta.includes('webp')?'image/webp':'image/jpeg';
          const ext=contentType==='image/png'?'png':contentType==='image/webp'?'webp':'jpg';
          const newPath=`uploads/${Date.now()}-story.${ext}`;
          await storage.write([{path:newPath,content:raw,contentType}]);
          const[u]=await storage.url([newPath]);
          image=u?.url||`/${newPath}`;
          imagePath=newPath;
        }catch(e){console.warn('Could not save base64 image to storage:',e)}
      }
      const record = {
        ...b,
        title,
        excerpt,
        body: bodyText,
        image,
        imagePath,
        time: relativeTime(createdAt),
        createdAt,
        likes: Number(b.likes)||0,
        comments: Number(b.comments)||0,
        views: Number(b.views)||0,
        published: b.workflow ? b.workflow === 'published' : true,
        status: b.workflow === 'scheduled' ? 'scheduled' : (b.workflow || 'published'),
        scheduledAt
      };
      delete record.token;
      delete record.workflow;
      const[id]=await db.add('posts',[record]);
      await syncPostBackup({ ...record, id }, 'add');
      try{await notifications.sendToTopic({topic:'funai-speaker-tv',notification:{title:'New FUNAI SPEAKER TV story',body:title},data:{postId:id||''}})}catch{}
      await audit('Published story',title);
      return json({id,ok:true,image,imagePath},201);
    }catch(err:any){
      console.error('Error creating post:',err);
      return error(err?.message||'Internal error creating post',500);
    }
  }],'PUT /api/admin/posts/:id':[async c=>{
    try{
      if(!await adminGuard(c))return error('Admin access required',403);
      let[p]=await db.get<Post>('posts',[c.params.id]);
      if(!p){const{items}=await db.list<Post>('posts',{limit:200});p=items.find((x:any)=>x.id===c.params.id)!}
      if(!p)return error('Story not found',404);
      const b=c.body as any;
      const title=String(b.title||p.title||'').trim();
      if(!title)return error('Story headline is required',400);
      const bodyText=String(b.body!==undefined?b.body:(p.body||'')).trim();
      const excerpt=String(b.excerpt||'').trim()||p.excerpt||(bodyText?bodyText.slice(0,180):title);
      const scheduledAt=b.workflow==='scheduled'&&b.scheduledAt?Number(b.scheduledAt):p.scheduledAt;
      const createdAt=Number(p.createdAt||0)||Date.now();
      let image=b.image!==undefined?String(b.image||''):(p.image||'');
      let imagePath=b.imagePath!==undefined?String(b.imagePath||''):(p.imagePath||'');
      if(image.startsWith('data:image/')){
        try{
          const comma=image.indexOf(',');
          const meta=image.slice(0,comma);
          const raw=image.slice(comma+1);
          const contentType=meta.includes('png')?'image/png':meta.includes('webp')?'image/webp':'image/jpeg';
          const ext=contentType==='image/png'?'png':contentType==='image/webp'?'webp':'jpg';
          const newPath=`uploads/${Date.now()}-story.${ext}`;
          await storage.write([{path:newPath,content:raw,contentType}]);
          const[u]=await storage.url([newPath]);
          image=u?.url||`/${newPath}`;
          imagePath=newPath;
        }catch(e){console.warn('Could not save base64 image to storage:',e)}
      }
      const record={...p,...b,id:c.params.id,title,excerpt,body:bodyText,image,imagePath,time:relativeTime(createdAt,p.time),createdAt,likes:p.likes||0,comments:p.comments||0,views:p.views||0,published:b.workflow?b.workflow==='published':p.published!==false,status:b.workflow||p.status||'published',scheduledAt};
      delete record.token;
      delete record.workflow;
      await db.update('posts',[{id:c.params.id,record}]);
      await syncPostBackup({ ...record }, 'add');
      await audit('Updated story',title);
      return json({ok:true,image,imagePath});
    }catch(err:any){
      console.error('Error updating post:',err);
      return error(err?.message||'Internal error updating post',500);
    }
  }],'DELETE /api/admin/posts/:id':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);let[p]=await db.get<Post>('posts',[c.params.id]);if(!p){const{items}=await db.list<Post>('posts',{limit:500});p=items.find((x:any)=>x.id===c.params.id||String(x.id).toLowerCase()===String(c.params.id).toLowerCase())!}const targetId=p?.id||c.params.id;const[comments,reactions,analytics]=await Promise.all([db.list<any>('comments',{limit:1000,filter:{postId:targetId}}),db.list<any>('reactions',{limit:1000,filter:{postId:targetId}}),db.list<any>('analytics',{limit:1000,filter:{postId:targetId}})]);await Promise.all([...comments.items.map((x:any)=>db.delete('comments',[x.id])),...reactions.items.map((x:any)=>db.delete('reactions',[x.id])),...analytics.items.map((x:any)=>db.delete('analytics',[x.id])),db.delete('posts',[targetId])]);await syncPostBackup({ id: targetId }, 'delete');await audit('Deleted story',p?.title||targetId);return json({deleted:true})}],'PUT /api/admin/submissions/:id':[async c=>{
    if(!await adminGuard(c))return error('Admin access required',403);
    let s:any=(await db.get<any>('submissions',[c.params.id]))[0];
    if(!s){
      const{items}=await db.list<any>('submissions',{limit:200});
      s=items.find((x:any)=>x.id===c.params.id || String(x.id).toLowerCase() === String(c.params.id).toLowerCase());
    }
    const status=String((c.body as any)?.status||'').toLowerCase();
    const rawText=String(s?.text||s?.content||s?.gist||s?.body||s?.title||(c.body as any)?.text||'').trim();
    const gistTitle=String(s?.title||(c.body as any)?.title||(rawText?rawText.slice(0,60)+(rawText.length>60?'...':''):'Campus Community Gist')).trim();
    const subId=s?.id||c.params.id;
    if(status==='approved'){
      if(s?.status==='approved' && s?.publishedPostId){
        return json({ok:true,postId:s.publishedPostId,status:'approved'});
      }
      const now=Date.now();
      const[id]=await db.add('posts',[{
        title:gistTitle||'Community Gist',
        excerpt:rawText?rawText.slice(0,180)+(rawText.length>180?'...':''):'Campus gist shared by the FUNAI community.',
        body:rawText||'Community gist submission.',
        category:'Gist',
        author:s?.anonymous?'Anonymous Community':(s?.name||'Campus Insider'),
        time:'Just now',
        createdAt:now,
        likes:0,
        comments:0,
        views:0,
        image:s?.image||'',
        gistStyle:s?.style||'hot',
        published:true,
        featured:false,
        breaking:false
      }]);
      if(s){
        await db.update('submissions',[{id:subId,record:{...s,status:'approved',publishedPostId:id,updatedAt:now}}]);
      }
      await audit('Approved gist',gistTitle);
      return json({ok:true,postId:id,status:'approved'});
    }else{
      const newStatus=status==='rejected'?'rejected':status||'reviewed';
      if(s){
        await db.update('submissions',[{id:subId,record:{...s,status:newStatus,updatedAt:Date.now()}}]);
      }
      await audit(newStatus==='rejected'?'Rejected gist':'Updated gist',gistTitle);
      return json({ok:true,status:newStatus});
    }
  }],'DELETE /api/admin/comments/:id':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const[cmt]=await db.get<any>('comments',[c.params.id]);if(!cmt)return error('Comment not found',404);await db.delete('comments',[c.params.id]);if(cmt.postId){const[p]=await db.get<Post>('posts',[cmt.postId]);if(p)await db.update('posts',[{id:cmt.postId,record:{...p,comments:Math.max(0,(p.comments||0)-1)}}])}return json({deleted:true})}],'POST /api/admin/authors':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const b=c.body as any;if(!b.name?.trim())return error('Author name required',400);const[id]=await db.add('authors',[{name:b.name.trim(),bio:(b.bio||'').trim()}]);await audit('Created author',b.name.trim());return json({id},201)}],'PUT /api/admin/authors/:id':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const[a]=await db.get<any>('authors',[c.params.id]);if(!a)return error('Author not found',404);const b=c.body as any;await db.update('authors',[{id:c.params.id,record:{...a,name:String(b.name||a.name).trim(),bio:String(b.bio||'').trim()}}]);return json({ok:true})}],'DELETE /api/admin/authors/:id':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const ok=await db.delete('authors',[c.params.id]);return ok[0]?json({deleted:true}):error('Author not found',404)}],'POST /api/newsletter/subscribe':[async({body})=>{const b=body as any;const email=String(b.email||'').trim().toLowerCase();if(!/^\S+@\S+\.\S+$/.test(email))return error('Valid email required',400);const existing=await db.list('newsletter',{limit:20,filter:{email}});if(existing.items.length)return json({subscribed:true,existing:true});const[id]=await db.add('newsletter',[{email,name:String(b.name||'').trim().slice(0,60),joinedAt:Date.now(),status:'active'}]);return json({subscribed:true,id},201)}],'POST /api/admin/events':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const b=c.body as any;if(!b.title||!b.date||!b.image)return error('Event title, date and image are required',400);const[id]=await db.add('events',[{title:b.title.trim(),description:String(b.description||'').trim(),date:b.date,time:String(b.time||''),location:String(b.location||'').trim(),image:b.image}]);await audit('Created event',b.title);return json({id},201)}],'PUT /api/admin/events/:id':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const[e]=await db.get<any>('events',[c.params.id]);if(!e)return error('Event not found',404);const b=c.body as any;if(!b.title||!b.date||!(b.image||e.image))return error('Event title, date and image are required',400);const record={...e,...b};delete record.id;await db.update('events',[{id:c.params.id,record}]);return json({ok:true})}],'DELETE /api/admin/events/:id':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const ok=await db.delete('events',[c.params.id]);return ok[0]?json({deleted:true}):error('Event not found',404)}], 'POST /api/admin/branding':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const b=c.body as any;const allowed=['image/jpeg','image/png','image/webp'];const raw=String(b.data||'');if(!raw||!allowed.includes(String(b.contentType||'')))return error('Only JPG, PNG or WEBP logos are allowed',400);if(raw.length>8*1024*1024)return error('Logo is too large. Maximum size is 8MB',413);const path=`branding/fstv-logo-${Date.now()}`;const ok=(await storage.write([{path,content:b.data,contentType:b.contentType}]))[0];if(!ok)return error('Logo upload failed',500);const{items}=await db.list<any>('site_branding',{limit:1});if(items.length)await db.update('site_branding',[{id:items[0].id,record:{...items[0],logoPath:path,updatedAt:Date.now()}}]);else await db.add('site_branding',[{logoPath:path,updatedAt:Date.now()}]);await audit('Updated site branding','FUNAI SPEAKER TV logo changed');const[u]=await storage.url([path]);return json({logoUrl:u?.url||''})}],'POST /api/admin/categories':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const name=String((c.body as any).name||'').trim();if(!name)return error('Category name required',400);const[id]=await db.add('categories',[{name,createdAt:Date.now()}]);return json({id},201)}],'DELETE /api/admin/categories/:id':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const ok=await db.delete('categories',[c.params.id]);return ok[0]?json({deleted:true}):error('Category not found',404)}],'POST /api/admin/members':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const b=c.body as any;const name=String(b.name||'').trim();if(!name)return error('Member name is required',400);const now=Date.now();const memberRecord={name,email:String(b.email||'').trim(),role:String(b.role||'Member').trim(),department:String(b.department||'').trim(),faculty:String(b.faculty||'').trim(),level:String(b.level||'').trim(),phone:String(b.phone||'').trim(),status:String(b.status||'Active').trim(),notes:String(b.notes||'').trim(),joinedAt:Number(b.joinedAt)||now,joinedDate:b.joinedDate||new Date(now).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})};const[id]=await db.add('members',[memberRecord]);await audit('Added formal member',name);return json({id,member:{id,...memberRecord}},201)}],'PUT /api/admin/members/:id':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const[m]=await db.get<any>('members',[c.params.id]);if(!m)return error('Member record not found',404);const b=c.body as any;const name=String(b.name||m.name).trim();if(!name)return error('Member name is required',400);const updatedRecord={...m,...b,name,id:c.params.id,updatedAt:Date.now()};await db.update('members',[{id:c.params.id,record:updatedRecord}]);await audit('Updated member',name);return json({ok:true,member:updatedRecord})}],'DELETE /api/admin/members/:id':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const[m]=await db.get<any>('members',[c.params.id]);if(!m)return error('Member record not found',404);await db.delete('members',[c.params.id]);await audit('Deleted member',m.name||'Community member');return json({deleted:true})}],'GET /api/admin/members/export':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const{items}=await db.list('members',{limit:1000});return json({members:items})}],'GET /api/admin/activity':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const{items}=await db.list('adminActivity',{limit:100});return json({activities:items})}],'POST /api/admin/polls':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const b=c.body as any;const question=String(b.question||'').trim();const options=Array.isArray(b.options)?b.options.map((x:any)=>String(x).trim()).filter(Boolean).slice(0,8):[];if(!question||options.length<2)return error('Question and at least two options required',400);const[id]=await db.add('polls',[{question,options:options.map(label=>({label,votes:0})),active:b.active!==false}]);return json({id},201)}],'PUT /api/admin/polls/:id':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const[p]=await db.get<Poll>('polls',[c.params.id]);if(!p)return error('Poll not found',404);const b=c.body as any;await db.update('polls',[{id:c.params.id,record:{...p,active:b.active!==false}}]);return json({ok:true})}],'DELETE /api/admin/polls/:id':[async c=>{if(!await adminGuard(c))return error('Admin access required',403);const deleted=await db.delete('polls',[c.params.id]);if(!deleted[0])return error('Poll not found',404);return json({deleted:true})}],'POST /api/notifications/subscribe':[requireAuth(),async c=>{await notifications.subscribeTopic({userIds:[c.user!.userId],topic:'funai-speaker-tv'});return json({ok:true})}]});
