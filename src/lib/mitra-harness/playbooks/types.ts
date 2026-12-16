import type { MitraSurface } from '../types';

export type PlaybookId =
  | 'screener'
  | 'notes'
  | 'platform_api'
  | 'holdings_execution'
  | 'attachments'
  | 'web_research'
  | 'rich_replies'
  | 'memory';

export interface PlaybookContext {
  readonly surface: MitraSurface;
  readonly userText: string;
  readonly recentUserText: string;
  readonly hasAttachments: boolean;
  readonly hasNotes: boolean;
  readonly canSearchWeb: boolean;
  readonly platformAccess: boolean;
  readonly canShowCards: boolean;
  readonly memoryOn: boolean;
  readonly canWriteMemory: boolean;
  readonly advisorToolsOnly: boolean;
  readonly platformCatalogText?: string;
}

export interface PlaybookModule {
  readonly id: PlaybookId;
  readonly version: string;
  readonly title: string;
  readonly shouldInclude: (ctx: PlaybookContext) => boolean;
  readonly build: (ctx: PlaybookContext) => string;
}

export interface SelectedPlaybooks {
  readonly modules: readonly PlaybookModule[];
  readonly matchedIds: readonly string[];
  readonly sections: readonly string[];
}
