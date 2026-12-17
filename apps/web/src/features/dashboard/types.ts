export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  visibility: 'PRIVATE' | 'SHARED' | 'PUBLIC';
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt: string | null;
  hasThumbnail: boolean;
  access: 'owner' | 'editor' | 'viewer' | 'public';
}

export interface TemplateSummary {
  id: string;
  name: string;
  description: string;
  expected: string;
}
