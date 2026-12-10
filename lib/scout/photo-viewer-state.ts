export type PhotoViewerSaveState = {
  /** In-flight save progress per photo URI (null = indeterminate). */
  savingByUri: Record<string, number | null>;
  /** Photos saved in this viewer session. */
  savedUris: Record<string, boolean>;
  /** Per-photo save error or non-fatal history persistence notice. */
  errorsByUri: Record<string, string>;
};

export const initialPhotoViewerSaveState: PhotoViewerSaveState = {
  savingByUri: {},
  savedUris: {},
  errorsByUri: {},
};

export type PhotoViewerSaveAction =
  | { type: 'start'; uri: string }
  | { type: 'progress'; uri: string; progress: number | null }
  | { type: 'success'; uri: string; historyError?: string }
  | { type: 'error'; uri: string; message: string }
  | { type: 'clear-error'; uri: string };

/**
 * Pure reducer for StoryPhotoViewer save state.
 * Keeps per-photo progress, saved flags, and errors isolated across gallery navigation
 * without invoking any React setState inside another state updater (Strict Mode safe).
 */
export function photoViewerSaveReducer(
  state: PhotoViewerSaveState,
  action: PhotoViewerSaveAction,
): PhotoViewerSaveState {
  switch (action.type) {
    case 'start': {
      const nextErrors = { ...state.errorsByUri };
      delete nextErrors[action.uri];
      return {
        ...state,
        savingByUri: { ...state.savingByUri, [action.uri]: null },
        errorsByUri: nextErrors,
      };
    }
    case 'progress': {
      if (!Object.prototype.hasOwnProperty.call(state.savingByUri, action.uri)) {
        return state;
      }
      if (state.savingByUri[action.uri] === action.progress) {
        return state;
      }
      return {
        ...state,
        savingByUri: { ...state.savingByUri, [action.uri]: action.progress },
      };
    }
    case 'success': {
      const nextSaving = { ...state.savingByUri };
      delete nextSaving[action.uri];
      const nextErrors = { ...state.errorsByUri };
      if (action.historyError) {
        nextErrors[action.uri] = action.historyError;
      } else {
        delete nextErrors[action.uri];
      }
      return {
        savingByUri: nextSaving,
        savedUris: { ...state.savedUris, [action.uri]: true },
        errorsByUri: nextErrors,
      };
    }
    case 'error': {
      const nextSaving = { ...state.savingByUri };
      delete nextSaving[action.uri];
      return {
        ...state,
        savingByUri: nextSaving,
        errorsByUri: { ...state.errorsByUri, [action.uri]: action.message },
      };
    }
    case 'clear-error': {
      if (!state.errorsByUri[action.uri]) return state;
      const nextErrors = { ...state.errorsByUri };
      delete nextErrors[action.uri];
      return { ...state, errorsByUri: nextErrors };
    }
    default:
      return state;
  }
}
