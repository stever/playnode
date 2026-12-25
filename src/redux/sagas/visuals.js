import axios from "axios";
import {fetchPreset} from "../../presets";
import {delay, put, race, select, take, takeEvery, takeLatest} from "redux-saga/effects";
import {actionTypes as trackActionTypes} from "../actions/track";
import {actionTypes as identityActionTypes, loggedOut, openLogin} from "../actions/identity";
import {
    actionTypes,
    getPresetsList,
    receivedPresetsList,
    getRandomPresetID,
    receivedRandomPresetID,
    enableAutoPresetChange,
    receivedPreset,
    receivedFavourites,
    favouriteFailed,
    unhideContents
} from "../actions/visuals";

const PRESET_CHANGE_INTERVAL_MS = 15000;

const SEARCH_DELAY_MS = 250;

export function* watchForCreatedAudioContextActions() {
    yield takeLatest(trackActionTypes.createdAudioContext, handleCreatedAudioContextAction);
}

export function* watchForGetPresetsListActions() {
    yield takeLatest(actionTypes.getPresetsList, handleGetPresetsListAction);
}

export function* watchForGetRandomPresetIDActions() {
    yield takeLatest(actionTypes.getRandomPresetID, handleGetRandomPresetIDAction);
}

export function* watchForGetPresetActions() {
    yield takeLatest(actionTypes.getPreset, handleGetPresetAction);
}

export function* watchForPresetsFilterActions() {
    yield takeLatest([
        actionTypes.setFavouritesOnly,
        actionTypes.setPresetsSearch,
        actionTypes.receivedFavourites,
        identityActionTypes.loggedOut
    ], handlePresetsFilterAction);
}

export function* watchForReceivedUserInfoActions() {
    yield takeLatest(identityActionTypes.receivedUserInfo, handleReceivedUserInfoAction);
}

export function* watchForSetFavouriteActions() {
    yield takeEvery(actionTypes.setFavourite, handleSetFavouriteAction);
}

export function* watchForEnableAutoPresetChangeActions() {
    yield takeLatest(actionTypes.enableAutoPresetChange, handleEnableAutoPresetChangeAction);
}

export function* watchForRouterActions() {
    yield takeLatest('@@router/LOCATION_CHANGE', handleRevealContentsAction);
}

function* getAuthHeaders() {
    const {authToken} = yield select((state) => state.identity);
    return authToken ? {'Authorization': `Bearer ${authToken}`} : {};
}

function* handleCreatedAudioContextAction() {
    while (true) {

        // Nothing is on rotation unless a track is playing: wait for one to start or carry on.
        const {isHidden} = yield select((state) => state.visuals);
        if (isHidden) {
            yield take(actionTypes.unhideVisuals);
        }

        // Start waiting again whenever the preset changes, so that each one is shown for the full time.
        // The wait is dropped when the track stops, and starts afresh when it next plays.
        const {elapsed} = yield race({
            elapsed: delay(PRESET_CHANGE_INTERVAL_MS),
            changed: take([actionTypes.receivedRandomPresetID, actionTypes.changePreset, actionTypes.showPreset]),
            stopped: take(actionTypes.hideVisuals)
        });

        // While the track is choosing the visuals for its sections, none are picked at random.
        const visuals = yield select((state) => state.visuals);
        if (elapsed && !visuals.isHidden && visuals.autoPresetChange && !visuals.visualsOff && !visuals.directed) {
            yield put(getRandomPresetID());
        }
    }
}

function* handleGetPresetsListAction(action) {
    const {favouritesOnly, presetsSearch} = yield select((state) => state.visuals);
    const headers = yield* getAuthHeaders();
    const response = yield axios.post(
        `/api/presets`,
        {
            offset: action.offset,
            limit: action.limit,
            orderBy: action.orderBy,
            order: action.order,
            favouritesOnly,
            search: presetsSearch.trim()
        }, {headers});

    // The place that was kept may be past the end by now, with fewer favourites or after logging out.
    // Show the last page there is instead.
    const {totalRows, presets} = response.data;
    if (action.offset > 0 && totalRows > 0 && presets.rows.length === 0) {
        const offset = Math.floor((totalRows - 1) / action.limit) * action.limit;
        yield put(getPresetsList(offset, action.limit, action.orderBy, action.order));
        return;
    }

    yield put(receivedPresetsList(response.data));
}

function* handleGetRandomPresetIDAction() {
    const {favouritesOnly, currentPresetID} = yield select((state) => state.visuals);
    const headers = yield* getAuthHeaders();

    try {
        const response = yield axios.get('/api/presets/random', {
            params: {favouritesOnly, exclude: currentPresetID},
            headers
        });
        yield put(receivedRandomPresetID(response.data));
    } catch (error) {
        // NOTE: An uncaught error here would end the saga, and the presets would stop changing.
        console.error('Unable to get a random preset:', error);
    }
}

function* handleGetPresetAction(action) {
    try {
        const data = yield fetchPreset(action.id);
        yield put(receivedPreset(data.name, data.preset));
    } catch (error) {
        // NOTE: An uncaught error here would end the saga, and no more presets could be shown.
        console.error('Unable to get the preset:', error);

        // A preset kept from an earlier visit that is no longer there: go back to changing by themselves.
        const {currentPresetID, currentPreset, autoPresetChange} = yield select((state) => state.visuals);
        if (action.id === currentPresetID && currentPreset == null && !autoPresetChange) {
            yield put(enableAutoPresetChange());
        }
    }
}

function* handlePresetsFilterAction(action) {

    // Wait for typing to stop.
    if (action.type === actionTypes.setPresetsSearch) {
        yield delay(SEARCH_DELAY_MS);
    }

    // Reload the list from the first page, keeping the page size and sort order.
    const {presetsList} = yield select((state) => state.visuals);
    if (presetsList) {
        yield put(getPresetsList(0, presetsList.limit, presetsList.orderBy, presetsList.order));
    }
}

function* handleReceivedUserInfoAction() {
    const headers = yield* getAuthHeaders();
    try {
        const response = yield axios.get('/api/me/favourites', {headers});
        yield put(receivedFavourites(response.data));
    } catch (error) {
        console.error('Unable to get favourites:', error);
    }
}

function* handleSetFavouriteAction(action) {
    const {id, isFavourite} = action;
    const headers = yield* getAuthHeaders();

    try {
        yield axios.request({
            url: `/api/me/favourites/${id}`,
            method: isFavourite ? 'put' : 'delete',
            headers
        });
    } catch (error) {
        yield put(favouriteFailed(id, isFavourite));

        // The login is no longer valid.
        if (error.response?.status === 403) {
            yield put(loggedOut());
            yield put(openLogin());
        }

        return;
    }

    // Show a new favourite in the list. One that was removed stays until the list is next loaded, so that
    // it can be added back.
    const {favouritesOnly, presetsList} = yield select((state) => state.visuals);
    if (isFavourite && favouritesOnly && presetsList) {
        const {offset, limit, orderBy, order} = presetsList;
        yield put(getPresetsList(offset, limit, orderBy, order));
    }
}

function* handleEnableAutoPresetChangeAction() {
    // Change straight away instead of waiting for the next interval.
    yield put(getRandomPresetID());
}

function* handleRevealContentsAction() {
    yield put(unhideContents());
}
