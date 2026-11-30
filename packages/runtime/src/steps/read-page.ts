import { MAX_HTML_CHARS } from '../html-text';
import type { StepHandler } from '../context';
import { done, optText } from './util';

/** code.read_page: the current tab's text, html, title and url (html ≤ 500 KB). */
export const readPage: StepHandler = async (p, { ctx }) => {
  const page = await ctx.host.readPage(optText(p, 'selector'));
  return done({ ...page, html: page.html.slice(0, MAX_HTML_CHARS) });
};
