import {actionTypes} from "../actions/window";

const initialState = {
    width: window.innerWidth,
    height: window.innerHeight
};

function resized(state, action) {
    return {...state, width: action.width, height: action.height};
}

const actionsMap = {
    [actionTypes.resized]: resized
};

export default function reducer(state = initialState, action) {
    const reducerFunction = actionsMap[action.type];
    return reducerFunction ? reducerFunction(state, action) : state;
}
