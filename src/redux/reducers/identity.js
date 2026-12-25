import {actionTypes} from "../actions/identity";
import {PLAIN, wearOwn} from "../../siteTheme";

export const initialState = {
    authToken: window.localStorage.auth,
    authError: null,
    userInfo: null,
    loginOpen: false
};

function receivedAuthToken(state, action) {
    if (action.remember === true) {
        window.localStorage.auth = action.authToken;
    }

    return {...state, authToken: action.authToken, authError: null, loginOpen: false};
}

function loginFailed(state, action) {
    return {...state, authError: action.error};
}

function receivedUserInfo(state, action) {
    // The theme they chose for themselves, if any, in place of the site's.
    wearOwn(action.userInfo && (action.userInfo.theme === PLAIN ? PLAIN : action.userInfo.themeCss));
    return {...state, userInfo: action.userInfo};
}

function loggedOut(state, action) {
    window.localStorage.removeItem('auth');
    wearOwn(null);
    return {...state, authToken: null, userInfo: null};
}

function openLogin(state, action) {
    return {...state, authError: null, loginOpen: true};
}

function closeLogin(state, action) {
    return {...state, loginOpen: false};
}

const actionsMap = {
    [actionTypes.receivedAuthToken]: receivedAuthToken,
    [actionTypes.loginFailed]: loginFailed,
    [actionTypes.receivedUserInfo]: receivedUserInfo,
    [actionTypes.loggedOut]: loggedOut,
    [actionTypes.openLogin]: openLogin,
    [actionTypes.closeLogin]: closeLogin,
};

export default function reducer(state = initialState, action) {
    const reducerFunction = actionsMap[action.type];
    return reducerFunction ? reducerFunction(state, action) : state;
}
