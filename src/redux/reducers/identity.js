import {actionTypes} from "../actions/identity";
import {PLAIN, wearOwn} from "../../siteTheme";

export const initialState = {
    authToken: window.localStorage.auth,
    authError: null,
    userInfo: null,
    loginOpen: false,
    loginCode: null, // {challenge, remember} while a code from the user's app is being asked for.
};

function receivedAuthToken(state, action) {
    if (action.remember === true) {
        window.localStorage.auth = action.authToken;
    }

    return {...state, authToken: action.authToken, authError: null, loginOpen: false, loginCode: null};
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
    return {...state, authError: null, loginOpen: true, loginCode: null};
}

function closeLogin(state, action) {
    return {...state, loginOpen: false};
}

function needLoginCode(state, action) {
    return {...state, authError: null, loginOpen: false, loginCode: {challenge: action.challenge, remember: action.remember}};
}

function cancelLoginCode(state, action) {
    return {...state, loginCode: null};
}

const actionsMap = {
    [actionTypes.receivedAuthToken]: receivedAuthToken,
    [actionTypes.loginFailed]: loginFailed,
    [actionTypes.receivedUserInfo]: receivedUserInfo,
    [actionTypes.loggedOut]: loggedOut,
    [actionTypes.openLogin]: openLogin,
    [actionTypes.closeLogin]: closeLogin,
    [actionTypes.needLoginCode]: needLoginCode,
    [actionTypes.cancelLoginCode]: cancelLoginCode,
};

export default function reducer(state = initialState, action) {
    const reducerFunction = actionsMap[action.type];
    return reducerFunction ? reducerFunction(state, action) : state;
}
