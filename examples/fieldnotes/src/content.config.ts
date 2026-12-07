import {defineCollection} from 'astro:content';
import {supaLoader} from '@supacms/client/astro';
export const collections={handbookSnapshot:defineCollection({loader:supaLoader({url:process.env.FIELDNOTES_CMS_URL??'http://127.0.0.1:4310',model:'fn-guide'})})};
