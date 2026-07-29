'use strict';

const os = require('os');
const path = require('path');

const HOME = os.homedir();
const CLAUDE_DIR = path.resolve(process.env.CLAUDE_DIR || path.join(HOME, '.claude'));
const CLAUDE_JSON = path.resolve(process.env.CLAUDE_JSON || path.join(HOME, '.claude.json'));
const PROJECTS_DIR = path.resolve(process.env.CLAUDE_PROJECTS_DIR || path.join(CLAUDE_DIR, 'projects'));
const SESSIONS_DIR = path.resolve(process.env.CLAUDE_SESSIONS_DIR || path.join(CLAUDE_DIR, 'sessions'));
const CREDENTIALS_PATH = path.resolve(process.env.CLAUDE_CREDENTIALS_PATH || path.join(CLAUDE_DIR, '.credentials.json'));
const UPDATE_RESULT_PATH = path.resolve(process.env.CLAUDE_UPDATE_RESULT_PATH || path.join(CLAUDE_DIR, '.last-update-result.json'));

module.exports = {
  CLAUDE_DIR,
  CLAUDE_JSON,
  PROJECTS_DIR,
  SESSIONS_DIR,
  CREDENTIALS_PATH,
  UPDATE_RESULT_PATH,
};
