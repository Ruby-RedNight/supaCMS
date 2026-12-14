import {z} from 'astro/zod';
const link = z.discriminatedUnion('kind', [
  z.object({_key:z.string().optional(), kind:z.literal('internal'), entry:z.string(), fragment:z.string().optional()}),
  z.object({_key:z.string().optional(), kind:z.literal('external'), href:z.string()}),
]);
export const richText = z.array(z.object({
  _type:z.literal('block'), _key:z.string(), style:z.enum(['normal','h1','h2','h3','blockquote']),
  listItem:z.enum(['bullet','number']).optional(), level:z.number().int().min(1).max(6).optional(),
  children:z.array(z.object({_type:z.literal('span'),_key:z.string(),text:z.string(),marks:z.array(z.string())})),
  markDefs:z.array(link.and(z.object({_key:z.string()}))),
}));
export const storySchema = z.object({
  title:z.string().min(1), summary:z.string(), category:z.enum(['Practice','Systems','Dispatches']),
  route:z.string(), author:z.string(), body:richText,
  meta:z.object({readingTime:z.number().int().positive(),edition:z.string()}),
  attachment:z.string().optional(), next:link.optional(),
  components:z.array(z.looseObject({_key:z.string(),kind:z.string()})).optional(),
  blocks:z.array(z.object({_key:z.string(),title:z.string(),text:z.string()})).optional(),
});
export const authorSchema = z.object({name:z.string(),bio:z.string(),route:z.string().optional()});
export const guideSchema = z.object({title:z.string(),summary:z.string(),chapter:z.string(),topic:z.string(),order:z.number().int(),body:richText});
export const sourceSchema = z.object({
  entry:z.string(),revision:z.number().int(),model:z.string(),modelVersion:z.number().int(),
  createdAt:z.string(),updatedAt:z.string(),publishedAt:z.string().nullable(),
  path:z.string().optional(),redirect:z.boolean().optional(),
});
