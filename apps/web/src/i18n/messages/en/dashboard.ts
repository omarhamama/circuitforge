import { plural } from '../types';

export const dashboard = {
  header: {
    search: 'Search projects',
  },
  title: 'Projects',
  subtitle: 'Schematics, simulations and revisions — saved to your account.',
  import: 'Import',
  newProject: 'New project',
  tabs: {
    recent: 'Recent',
    archived: 'Archived',
  },
  projectCount: plural({ one: '{count} project', other: '{count} projects' }),
  card: {
    edited: 'Edited {time}',
    /** Badges for projects you don't own (the API's `access`) and public ones. */
    access: {
      editor: 'editor',
      viewer: 'viewer',
      public: 'public',
    },
    publicBadge: 'public',
    actionsFor: 'Actions for {name}',
  },
  menu: {
    open: 'Open',
    rename: 'Rename',
    duplicate: 'Duplicate',
    exportFile: 'Export file',
    archive: 'Archive',
    restore: 'Restore',
    delete: 'Delete',
  },
  notices: {
    imported: 'Imported "{name}"',
    tooLarge: 'Project files are limited to 5 MB',
    invalidJson: 'That file is not valid JSON',
    requestFailed: 'Request failed',
  },
  empty: {
    noMatch: 'No projects match your search',
    noArchived: 'No archived projects',
    none: 'No projects yet',
    hint: 'Start from an example — like a 5 V source across a 1 kΩ resistor — and run a real ngspice simulation.',
  },
  renameDialog: {
    title: 'Rename project',
    name: 'Name',
  },
  deleteDialog: {
    title: 'Delete project?',
    description: '"{name}" and all of its revisions and simulation results will be permanently deleted.',
    confirm: 'Delete permanently',
  },
  newProjectDialog: {
    title: 'New project',
    description: 'Start from a blank sheet or a verified example circuit.',
    name: 'Name',
    untitled: 'Untitled project',
    descriptionLabel: 'Description',
    create: 'Create project',
    failed: 'Failed to create project',
  },
};
