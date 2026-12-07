import {test} from 'node:test';
import assert from 'node:assert/strict';
import {signature,verifySignature,seal,unseal,destination,isPublicIPv4} from '../src/webhooks.js';
import {publicationTime} from '../src/scheduling.js';
import {permitModels} from '../src/access.js';
import {parseTransform} from '../src/assets.js';
import {collectLinks} from '../src/structure.js';
import {diff} from '../src/workflows.js';

const key=Buffer.alloc(32,7).toString('base64');
test('webhook encryption round trips without storing plaintext',()=>{const ciphertext=seal('secret',key);assert.ok(!ciphertext.includes('secret'));assert.equal(unseal(ciphertext,key),'secret');assert.notEqual(seal('secret',key),ciphertext);});
test('webhook ciphertext rejects tampering',()=>{const c=seal('secret',key).split('.');c[1]=Buffer.from('badbad').toString('base64');assert.throws(()=>unseal(c.join('.'),key));});
test('webhook encryption rejects invalid key lengths',()=>{for(const key of ['','abc',Buffer.alloc(16).toString('base64')])assert.throws(()=>seal('secret',key));});
test('webhook signatures verify exact raw bytes',()=>{const body='{"event":"published"}',now=1700000000000;const s=signature(body,'key',now/1000);assert.equal(verifySignature(body,'key',s,now),true);assert.equal(verifySignature(body+' ','key',s,now),false);});
test('webhook signatures reject the wrong signing secret',()=>assert.equal(verifySignature('{}','wrong',signature('{}','key',1000),1000000),false));
test('webhook signatures reject expired and future timestamps',()=>{const s=signature('{}','key',1000);for(const now of [0,2000000])assert.equal(verifySignature('{}','key',s,now),false);});
test('webhook signatures reject malformed headers without throwing',()=>{for(const s of ['','v1=abc','t=1,v1=zz','t=-1,v1='+'a'.repeat(64)])assert.equal(verifySignature('{}','key',s),false);});
for(const address of ['127.0.0.1','10.0.0.1','172.16.0.1','192.168.1.1','169.254.169.254','0.0.0.0','224.0.0.1','::1','::ffff:127.0.0.1','bad'])test(`webhook network policy rejects ${address}`,()=>assert.equal(isPublicIPv4(address),false));
test('webhook network policy allows ordinary public IPv4',()=>assert.equal(isPublicIPv4('8.8.8.8'),true));
for(const url of ['http://hooks.example.com/x','https://other.example.com/x','https://user:pass@hooks.example.com/x','https://hooks.example.com:444/x','https://hooks.example.com/x#fragment'])test(`webhook registration rejects ${url}`,()=>assert.throws(()=>destination(url,['hooks.example.com'])));
test('webhook destination preserves allowlisted HTTPS paths',()=>assert.equal(destination('https://hooks.example.com/build',['hooks.example.com']).pathname,'/build'));
test('explicit timezone offsets normalize to the same instant',()=>assert.equal(publicationTime('2030-09-15T09:00:00-05:00'),publicationTime('2030-09-15T14:00:00Z')));
test('leap-day validation handles leap and non-leap years',()=>{assert.equal(publicationTime('2028-02-29T00:00:00Z'),'2028-02-29T00:00:00.000Z');assert.throws(()=>publicationTime('2030-02-29T00:00:00Z'));});
test('model allowlists reject even one outside model in a batch',()=>assert.throws(()=>permitModels({id:'a',scopes:[],models:['page']},['page','secret'])));
test('model allowlists allow matching batches and unrestricted identities',()=>{permitModels({id:'a',scopes:[],models:['page']},['page']);permitModels({id:'a',scopes:[],models:null},['anything']);});
test('image transforms enforce supported sizes',()=>{assert.deepEqual(parseTransform({width:'800',height:'600',resize:'cover'}),{width:800,height:600,resize:'cover'});for(const width of ['0','2501','no','1.5'])assert.throws(()=>parseTransform({width}));});
test('image transforms reject unknown fit strategies',()=>assert.throws(()=>parseTransform({resize:'stretch'})));
test('absent image transforms stay undefined',()=>assert.equal(parseTransform({}),undefined));
test('nested reference extraction produces stable escaped JSON pointers',()=>{const s={type:'object',properties:{'a/b':{type:'array',items:{type:'string','x-cms-reference':'author'}}}};assert.deepEqual(collectLinks(s,{'a/b':['alice','bob']}),[{path:'/a~1b/0',target:'alice',model:'author',asset:false},{path:'/a~1b/1',target:'bob',model:'author',asset:false}]);});
test('asset annotations identify asset links separately from entry links',()=>assert.deepEqual(collectLinks({type:'object',properties:{image:{type:'string','x-cms-asset':true}}},{image:'hero'}),[{path:'/image',target:'hero',asset:true}]));
test('absent optional references do not create phantom links',()=>assert.deepEqual(collectLinks({type:'object',properties:{author:{type:'string','x-cms-reference':'author'}}},{}),[]));
test('field diffs preserve additions, removals, and escaped paths',()=>assert.deepEqual(diff({'a/b':1,old:true},{'a/b':2,new:true}),[{op:'replace',path:'/a~1b',before:1,after:2},{op:'add',path:'/new',after:true},{op:'remove',path:'/old',before:true}]));

test('webhook signature verification rejects padded and oversized timestamps safely',()=>{
 const now=1700000000000;
 assert.equal(verifySignature('{}','s',signature('{}','s',1700000000).replace('t=','t=0'),now),false);
 assert.equal(verifySignature('{}','s',`t=${'9'.repeat(100)},v1=${'a'.repeat(64)}`,now),false);
});
test('matching conditional branches extract only their active references',()=>{
 const schema={type:'object',if:{required:['enabled']},then:{properties:{author:{type:'string','x-cms-reference':'author'}}},else:{properties:{page:{type:'string','x-cms-reference':'page'}}}};
 assert.deepEqual(collectLinks(schema,{enabled:true,author:'a',page:'p'}).map(l=>l.target),['a']);
 assert.deepEqual(collectLinks(schema,{author:'a',page:'p'}).map(l=>l.target),['p']);
});
test('dependent schemas extract references only when the controlling property exists',()=>{
 const schema={type:'object',dependentSchemas:{enabled:{properties:{author:{type:'string','x-cms-reference':'author'}}}}};
 assert.equal(collectLinks(schema,{author:'a'}).length,0);assert.equal(collectLinks(schema,{enabled:false,author:'a'}).length,1);
});
test('conflicting reference model annotations do not silently overwrite each other',()=>{
 assert.throws(()=>collectLinks({type:'object',allOf:[{properties:{ref:{type:'string','x-cms-reference':'author'}}},{properties:{ref:{type:'string','x-cms-reference':'page'}}}]},{ref:'a'}));
});
