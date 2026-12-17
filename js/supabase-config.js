/**
 * supabase-config.js: which Supabase project this site talks to.
 * Don't edit by hand: run  py -3 configure.py  so the Content-Security-Policy in the three
 * HTML pages is updated too.
 *
 * Both values are PUBLIC by design (every visitor's browser downloads them). What protects the
 * data is Row Level Security in the database. The secret / service_role key must NEVER be here.
 */
'use strict';

export const SUPABASE_URL = 'https://your-project.supabase.co';
export const SUPABASE_KEY = 'your-publishable-key';

export const isConfigured = !SUPABASE_URL.includes('your-project');
