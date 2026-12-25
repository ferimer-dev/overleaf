import Settings from '@overleaf/settings'
import ProjectEditorHandler from '../../app/src/Features/Project/ProjectEditorHandler.mjs'
import TrackChangesRouter from './app/src/TrackChangesRouter.mjs'

/**
 * Track changes and comments (review panel) for Overleaf Community Edition.
 *
 * The editor, document-updater, docstore and chat already support tracked
 * changes and comment threads; this module adds the web routes that the
 * review panel uses, and shows the panel in the editor.
 *
 * @import { WebModule } from "../../types/web-module"
 */

if (Settings.trackChanges?.enabled !== false) {
  ProjectEditorHandler.trackChangesAvailable = true
}

/** @type {WebModule} */
const TrackChangesModule = {
  router: TrackChangesRouter,
}

export default TrackChangesModule
