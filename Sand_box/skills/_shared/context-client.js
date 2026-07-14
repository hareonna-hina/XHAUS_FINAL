#!/usr/bin/env node
/**
 * 沙盒活跃上下文 — GET/POST /context/active
 */
const { get, post } = require('./sandbox-client');

async function fetchContext(userId = process.env.SANDBOX_USER_ID || 'default') {
  const data = await get('/context/active', { user_id: userId });
  return data.context || data;
}

async function patchContext(patch, userId = process.env.SANDBOX_USER_ID || 'default') {
  const data = await post('/context/active', { user_id: userId, ...patch });
  return data.context || data;
}

module.exports = { fetchContext, patchContext };
