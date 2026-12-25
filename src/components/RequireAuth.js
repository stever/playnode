import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {getUserInfo} from "../redux/actions/identity";

class RequireAuth extends React.Component {

    static propTypes = {
        userInfo: PropTypes.object, // Redux identity state - may be null
        authToken: PropTypes.string, // Redux identity state - may be null
        onGetUserInfo: PropTypes.func.isRequired, // Redux identity action
    };

    render() {
        return this.props.userInfo
            ? <React.Fragment>{this.props.children}</React.Fragment>
            : <React.Fragment/>
    }

    componentDidMount() {
        this.checkAuth();
    }

    componentDidUpdate(prevProps, prevState, snapshot) {
        this.checkAuth();
    }

    checkAuth() {
        if (this.props.authToken && !this.props.userInfo) {
            this.props.onGetUserInfo(this.props.authToken);
        }
    }
}

const mapReduxStateToProps = (state) => ({
    userInfo: state.identity.userInfo,
    authToken: state.identity.authToken
});

const mapReduxDispatchToProps = (dispatch) => ({
    onGetUserInfo: (authToken) => dispatch(getUserInfo(authToken))
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(RequireAuth);