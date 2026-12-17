import { common } from './common';
import { auth } from './auth';
import { errors } from './errors';
import { dashboard } from './dashboard';
import { dialogs } from './dialogs';
import { editor } from './editor';
import { sim } from './sim';
import { pcb } from './pcb';
import { viewer3d } from './viewer3d';
import { firmware } from './firmware';
import { assistant } from './assistant';
import { diag } from './diag';
import { library } from './library';
import type { Translation } from '../types';

/** English: the source messages. Other locales are typed against these. */
export const en = { common, auth, errors, dashboard, dialogs, editor, sim, pcb, viewer3d, firmware, assistant, diag, library };

export type Messages = Translation<typeof en>;
