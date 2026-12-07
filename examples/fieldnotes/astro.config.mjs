import {defineConfig} from 'astro/config';
import node from '@astrojs/node';
export default defineConfig({output:'server',adapter:node({mode:'standalone'}),server:{host:'127.0.0.1',port:4321},security:{allowedDomains:[{protocol:'http',hostname:'127.0.0.1'},{protocol:'http',hostname:'localhost'}]},vite:{server:{fs:{allow:['../..'],deny:['**/.credentials.json','**/.dogfood*','**/.env*','**/*.{crt,pem}','**/.git/**','**/.local-logs/**']}}}});
