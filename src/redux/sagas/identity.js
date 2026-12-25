import {put, select, takeLatest} from "redux-saga/effects";
import axios from "axios";
import {
    actionTypes,
    receivedAuthToken,
    loginFailed,
    needLoginCode,
    receivedUserInfo,
    loggedOut
} from "../actions/identity";

export function* watchForAttemptLoginActions() {
    yield takeLatest(actionTypes.attemptLogin, handleAttemptLoginAction);
}

export function* watchForGetUserInfoActions() {
    yield takeLatest(actionTypes.getUserInfo, handleGetUserInfoAction);
}

export function* watchForLogoutActions() {
    yield takeLatest(actionTypes.logout, handleLogoutAction);
}

function* handleAttemptLoginAction(action) {
    try {

        const response = yield axios.post('/login', {
            username: action.username,
            password: action.password
        });

        // 202: the password was right, and the user has a second step. A code is asked for.
        if (response.status === 202) {
            yield put(needLoginCode(response.data.challenge, action.remember));
        } else {
            yield put(receivedAuthToken(response.data, action.remember));
        }

    } catch (error) {
        yield put(loginFailed(error));
    }
}

function* handleGetUserInfoAction(action) {
    try {

        const response = yield axios.get('/api/me', {
            withCredentials: 'include',
            headers: {
                'Authorization': `Bearer ${action.authToken}`
            }
        });

        yield put(receivedUserInfo(response.data));

    } catch (error) {
        yield put(loggedOut());
    }
}

function* handleLogoutAction(action) {
    try {

        const identity = yield select((state) => state.identity);

        yield axios.post('/logout', {}, {
            withCredentials: 'include',
            headers: {
                'Authorization': `Bearer ${identity.authToken}`
            }
        });

    } catch (error) {
        // Ignored
    }

    yield put(loggedOut());
}
