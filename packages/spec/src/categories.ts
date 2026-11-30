import { z } from 'zod';

export const CATEGORIES = ['shopping', 'work', 'study', 'money', 'news', 'productivity'] as const;
export const CategorySchema = z.enum(CATEGORIES);
export type Category = z.infer<typeof CategorySchema>;
