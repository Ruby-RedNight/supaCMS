import {defineLiveCollection} from 'astro:content';
import {supaLiveLoader} from '@supacms/client/astro';
import {renderRichText, type RichTextBlock, type ContentSource} from '@supacms/client/delivery';
import {contentFor,cmsUrl} from './lib/cms';
import {storySchema, authorSchema, guideSchema, sourceSchema} from './lib/schemas';
const connection = {url:cmsUrl,content:contentFor};
const renderBody = (data: {body:RichTextBlock[]}, source:ContentSource) => renderRichText(data.body,{source:{entry:source.entry}});
export const collections = {
  stories: defineLiveCollection({
    schema:storySchema.extend({_cms:sourceSchema}),
    loader:supaLiveLoader({...connection,model:'fn-story',parse:data=>storySchema.parse(data),render:renderBody}),
  }),
  authors: defineLiveCollection({
    schema:authorSchema.extend({_cms:sourceSchema}),
    loader:supaLiveLoader({...connection,model:'fn-author',parse:data=>authorSchema.parse(data)}),
  }),
  handbook: defineLiveCollection({
    schema:guideSchema.extend({_cms:sourceSchema}),
    loader:supaLiveLoader({...connection,model:'fn-guide',query:{order:[{path:'/order',direction:'asc'}]},parse:data=>guideSchema.parse(data),render:renderBody}),
  }),
};
