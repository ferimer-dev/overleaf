import ZoteroRouter from './app/src/ZoteroRouter.mjs'
import ZoteroAgent from './app/src/ZoteroAgent.mjs'

/**
 * Zotero integration for Overleaf Community Edition.
 *
 * Users link their Zotero account (OAuth, or a Zotero API key), then import
 * their personal library or a group library into a project as a .bib file
 * that can be refreshed from the file view.
 *
 * @import { WebModule } from "../../types/web-module"
 */

/** @type {WebModule} */
const ZoteroModule = {
  router: ZoteroRouter,
  linkedFileAgents: {
    zotero: () => ZoteroAgent,
  },
}

export default ZoteroModule
