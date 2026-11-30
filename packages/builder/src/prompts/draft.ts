import type { BuiltPrompt } from '@once/ai';
import { CATEGORIES, type OutSchema, type Recipe } from '@once/spec';
import { builtPrompt } from '../call';
import { catalogTable, hardRules } from '../catalog-table';
import type { BuildInput, Plan } from '../plan';
import { repairNote, type RepairRequest } from '../repair';
import { inputText } from './plan';

/**
 * OutSchema can't describe a recipe (free-form step params, depth > 4), so the recipe travels as JSON text
 * and Zod plus the validator are its real schema.
 */
export const RECIPE_OUT: OutSchema = { type: 'object', properties: { recipe: { type: 'string' } }, required: ['recipe'] };

export const RECIPE_FORMAT = [
  'Recipe format (JSON):',
  `{"specVersion":1, "id": kebab-case slug, "version":"0.1.0", "title": ≤60 chars, "description": ≤400 chars, "kind":"watch"|"transform"|"act", "category": one of ${CATEGORIES.join('|')}, "tags"?: ≤5,`,
  ' "trigger": {"type":"manual"} | {"type":"schedule","every":{"minutes":N}} | {"type":"schedule","dailyAt":"HH:MM"} | {"type":"schedule","weekly":{"day":0-6,"at":"HH:MM"}} | {"type":"schedule","monthly":{"day":1-28,"at":"HH:MM"}} | {"type":"page_visit","urlPatterns":[...]},',
  ' "permissions": [...], "sites"?: [match patterns like "https://shop.example.org/*"],',
  ' "inputs": [{"key","label","kind":"text"|"longtext"|"url"|"number"|"select"|"list","required":bool,"scope":"install"|"run","options"?:[...],"default"?}],',
  ' "targets"?: {"<key>": {"description","role"?,"commit"?:true,"many"?:true,"binding":"<binding id>"}},',
  ' "setup"?: {"bindings":[{"id","purpose","page":"{{inputs.url}}","kind":"fields"|"targets","fields"?:[{"name","description","parse":"text"|"number"|"price"|"date"|"present"|"match","required":bool}],"targets"?:["<target key>"]}]},',
  ' "steps": [ code: {"id","kind":"code.*","with":{params},"confirm"?:true,"if"?,"forEach"?}',
  '          | ai: {"id","kind":"ai.*","instruction","input":"<template>","output":<OutSchema>,"examples"?:[{"input","output"}],"route":"local_first"|"cloud_first"|"local_only"|"cloud_only","checks":[...],"compile"?:{"binding","source"}}',
  '          | act: {"id","kind":"act.*","target"?:"<target key>","with"?:{params}} ],',
  ' "cloud"?: {"allow":bool,"reason"?}}',
  'OutSchema: {"type":"string","enum"?,"maxLength"?,"format"?:"date"|"url"|"email"} | {"type":"number","min"?,"max"?} | {"type":"boolean"} | {"type":"array","items":OutSchema,"maxItems"?} | {"type":"object","properties":{...},"required":[...]}; depth ≤ 4, ≤ 30 properties.',
  'Checks: {"type":"required"|"grounded"|"agree","fields":[...]} | {"type":"enum","field","values"} | {"type":"length","field","min"?,"max"?} | {"type":"pattern","field","regex"} | {"type":"not_equal_input","field"} | {"type":"language","field","lang"}.',
  'act.sequence: {"id","kind":"act.sequence","forEach":"{{inputs.list}}","with":{"steps":[act sub-steps without ids]}}.',
].join('\n');

/** LLD §2.5, shortened: shows a compiled watch recipe. */
export const EXAMPLE_RECIPE: Recipe = {
  specVersion: 1, id: 'price-stock-alert', version: '1.0.0', kind: 'watch', category: 'shopping',
  title: 'Price and stock alert',
  description: 'Checks a product page on a schedule and tells you when the price drops below your number or it is back in stock.',
  trigger: { type: 'schedule', every: { minutes: 60 } },
  permissions: ['net.fetch', 'storage.local', 'notify', 'cloud.ai'],
  inputs: [
    { key: 'url', label: 'Product page', kind: 'url', required: true, scope: 'install' },
    { key: 'target', label: 'Alert below price', kind: 'number', required: true, scope: 'install' },
  ],
  setup: { bindings: [{ id: 'product', purpose: 'Where the price and stock status are on your product page', page: '{{inputs.url}}', kind: 'fields',
    fields: [{ name: 'price', description: 'current selling price', parse: 'price', required: true },
      { name: 'inStock', description: 'whether the item can be bought now', parse: 'match', required: true }] }] },
  steps: [
    { id: 'page', kind: 'code.fetch_page', with: { url: '{{inputs.url}}' } },
    { id: 'changed', kind: 'code.diff', with: { key: 'page', text: '{{steps.page.text}}' } },
    { id: 'facts', kind: 'ai.extract', if: '{{steps.changed.changed}}',
      instruction: 'Extract the current price as a number and whether the item is in stock.',
      input: '{{steps.page.text | trim:4000}}',
      output: { type: 'object', properties: { price: { type: 'number' }, inStock: { type: 'boolean' } }, required: ['price', 'inStock'] },
      examples: [{ input: 'Blue kettle ... Now 24.99 ... In stock', output: { price: 24.99, inStock: true } }],
      route: 'local_first', checks: [{ type: 'grounded', fields: ['price'] }],
      compile: { binding: 'product', source: '{{steps.page.html}}' } },
    { id: 'hit', kind: 'code.compare', if: '{{steps.facts.inStock}}', with: { left: '{{steps.facts.price}}', op: 'lt', right: '{{inputs.target}}' } },
    { id: 'alert', kind: 'code.notify', if: '{{steps.hit.result}}', with: { title: 'Price dropped', body: 'Now {{steps.facts.price}}', url: '{{inputs.url}}' } },
  ],
};

export interface DraftPromptInput { plan: Plan; input: BuildInput; minScheduleMinutes?: number; repair?: RepairRequest }

export function buildDraftPrompt({ plan, input, minScheduleMinutes, repair }: DraftPromptInput): BuiltPrompt {
  const userText = inputText(input);
  return builtPrompt([
    'You write a Once recipe from a plan. Reply with JSON only: {"recipe": "<the whole recipe as a JSON string>"}.',
    hardRules(minScheduleMinutes),
    catalogTable(),
    RECIPE_FORMAT,
    `Example recipe:\n${JSON.stringify(EXAMPLE_RECIPE)}`,
    `Plan:\n${JSON.stringify(plan)}`,
    userText,
    repair ? repairNote(repair) : '',
  ], userText);
}
