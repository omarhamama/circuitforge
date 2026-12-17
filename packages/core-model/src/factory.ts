import {
  CURRENT_SCHEMA_VERSION,
  DOCUMENT_FORMAT,
  type ProjectDocument,
  type Sheet,
  type SimulationConfig,
} from './document';
import { newId } from './ids';
import { emptyProjectLibrary } from './library';

export function createSheet(name = 'Sheet 1', id = newId('sheet')): Sheet {
  return { id, name, components: [], wires: [], junctions: [], labels: [], texts: [], probes: [] };
}

export function defaultSimulationConfig(): SimulationConfig {
  return {
    activeAnalysis: 'op',
    dc: { source: '', start: '0', stop: '5', step: '0.05' },
    tran: { tstop: '5m', tstep: '10u', tstart: '0', uic: false },
    digital: defaultDigitalConfig(),
  };
}

export function defaultDigitalConfig(): SimulationConfig['digital'] {
  return { stopTime: '4', liveSpeed: '1', vdd: '5', outputResistance: '50', edgeTime: '5n' };
}

export function createEmptyDocument(name = 'Untitled project', description = ''): ProjectDocument {
  const sheet = createSheet();
  return {
    format: DOCUMENT_FORMAT,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    meta: { name, description },
    settings: { gridSize: 10 },
    schematic: { sheets: [sheet], activeSheetId: sheet.id },
    simulation: defaultSimulationConfig(),
    pcb: null,
    firmware: [],
    library: emptyProjectLibrary(),
  };
}
