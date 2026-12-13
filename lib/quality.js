'use strict';

const { extractNote, checkNoteStructure, decorateNote } = require('./core/note');
const { validateSourceCheck } = require('./core/evidence');

module.exports = { extractNote, checkNoteStructure, validateSourceCheck, decorateNote };
