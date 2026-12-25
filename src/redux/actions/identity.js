export const actionTypes = {
    attemptLogin: 'identity/attemptLogin',
    receivedAuthToken: 'identity/receivedAuthToken',
    loginFailed: 'identity/loginFailed',
    getUserInfo: 'identity/getUserInfo',
    receivedUserInfo: 'identity/receivedUserInfo',
    logout: 'identity/logout',
    loggedOut: 'identity/loggedOut',
    openLogin: 'identity/openLogin',
    closeLogin: 'identity/closeLogin',
};

export const attemptLogin = (username, password, remember) => ({
    type: actionTypes.attemptLogin,
    username, password, remember
});

export const receivedAuthToken = (authToken, remember) => ({
    type: actionTypes.receivedAuthToken,
    authToken, remember
});

export const loginFailed = (error) => ({
    type: actionTypes.loginFailed,
    error
});

export const getUserInfo = (authToken) => ({
    type: actionTypes.getUserInfo,
    authToken
});

export const receivedUserInfo = (userInfo) => ({
    type: actionTypes.receivedUserInfo,
    userInfo
});

export const logout = () => ({
    type: actionTypes.logout
});

export const loggedOut = (authToken) => ({
    type: actionTypes.loggedOut
});

export const openLogin = () => ({
    type: actionTypes.openLogin
});

export const closeLogin = () => ({
    type: actionTypes.closeLogin
});
