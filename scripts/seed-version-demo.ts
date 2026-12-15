import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {SupaCMS} from '../src/sdk.js';
import {pathToFileURL} from 'node:url';

export async function seedVersions(url:string, credentials:{editor:string;reviewer:string}){
const cms=new SupaCMS(url,credentials.editor),reviewer=new SupaCMS(url,credentials.reviewer);
const id='fn-versions';
try{await cms.raw('get','/v1/entries/'+id);console.log('Existing version example preserved.');return;}catch(e:any){if(e.status!==404)throw e;}
const source=await cms.raw('get','/v1/entries/fn-design');
const call=(method:string,path:string,body:any)=>cms.raw(method,path,{body,idempotencyKey:randomUUID()});
const variants=[
 ['A notebook, before it becomes a story','Revision 1 · The first sketch. An idea about collecting small observations before deciding what they mean.','FIRST SKETCH','We started with a notebook. No grand plan, just a place to collect the details we might otherwise miss.'],
 ['Small observations make better stories','Revision 2 · The published edition. The rough idea becomes a practical guide to paying attention.','PUBLISHED EDITION','A good story starts with attention. Write down one detail each day: the question someone asks, a surprising choice, a small change in how something works.'],
 ['The next chapter starts with a question','Revision 3 · The next draft. A new headline, a sharper introduction, and an invitation to the reader.','NEXT EDITION','What have you noticed today? Our next edition turns the notebook into a shared practice. Bring one observation and one question. We will build the next story together.']
];
for(const [i,[title,summary,edition,text]] of variants.entries()){
 const data={...source.data,title,summary,route:'/journal/a-story-in-three-versions',attachment:undefined,next:undefined,meta:{readingTime:i+2,edition},body:[{_type:'block',_key:'opening',style:'normal',children:[{_type:'span',_key:'text',text,marks:[]}],markDefs:[]}],blocks:[{_key:'version',title:'You are viewing revision '+(i+1),text:'Use the version picker in the preview dock to see the headline, introduction, and edition change. Switching versions does not restore or publish content.'}]};
 await call(i?'put':'post',i?'/v1/entries/'+id:'/v1/entries',i?{expected_revision:i,data}:{id,model:'fn-story',data});
}
const release='fn-version-example-'+randomUUID().slice(0,8);await call('post','/v1/releases',{id:release,entries:[{entry:id,revision:2,expected_published_revision:null}]});await reviewer.raw('post','/v1/releases/'+release+'/approve',{body:{},idempotencyKey:randomUUID()});await call('post','/v1/releases/'+release+'/publish',{});
console.log('Version demo ready: revision 1 sketch, revision 2 published, revision 3 draft.');

}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 await seedVersions('http://127.0.0.1:4310', JSON.parse(await readFile('examples/fieldnotes/.credentials.json','utf8')));
}
