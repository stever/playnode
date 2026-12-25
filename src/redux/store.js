import {createStore, combineReducers, applyMiddleware} from "redux";
import createSagaMiddleware from "redux-saga";
import {connectRouter, routerMiddleware } from "connected-react-router";
import {createBrowserHistory} from "history";
import {routerConfirmation} from "../unsaved";
import {actionTypes as trackActionTypes} from "./actions/track";

// Reducers
import identityReducer from "./reducers/identity";
import trackReducer from "./reducers/track";
import visualsReducer from "./reducers/visuals";
import windowReducer from "./reducers/window";

// Sagas
import {recorder} from "../recording";
import * as identitySagas from "./sagas/identity";
import * as trackSagas from "./sagas/track";
import * as visualsSagas from "./sagas/visuals";
import * as windowSagas from "./sagas/window";

const loggingMiddleware = (store) => {
    return (next) => {
        return (action) => {

            // Hide the following message. There's too many of them!
            if (action.type === trackActionTypes.timeUpdated) {
                return next(action); // Don't log.
            }

            // console.groupCollapsed(`Action: ${action.type}`);
            console.group(`Action: ${action.type}`);
            console.log('Action:', action);
            console.log('Previous state:', store.getState());
            const result = next(action);
            console.log('New state:', store.getState());
            console.groupEnd();
            return result;
        }
    }
};

// Before leaving a page with something unsaved on it, the router asks (see unsaved.js).
export const history = createBrowserHistory({getUserConfirmation: routerConfirmation});
const sagaMiddleware = createSagaMiddleware();

const rootReducer = combineReducers({
    router: connectRouter(history),
    identity: identityReducer,
    track: trackReducer,
    visuals: visualsReducer,
    window: windowReducer
});

export const store = createStore(rootReducer,
    applyMiddleware(routerMiddleware(history), loggingMiddleware, sagaMiddleware));

const sagas = {
    ...identitySagas,
    ...trackSagas,
    ...visualsSagas,
    ...windowSagas
};

// The visuals are part of a mix that is being written down: each change of visual is told to the recorder.
let visualShown = null;
const noteVisual = () => {
    const id = store.getState().visuals.currentPresetID;
    if (id !== visualShown) {
        visualShown = id;
        recorder.noteVisual(id);
    }
};
store.subscribe(noteVisual);
noteVisual();

for (const name in sagas) {
    if (sagas.hasOwnProperty(name)) {
        sagaMiddleware.run(sagas[name]);
    }
}
