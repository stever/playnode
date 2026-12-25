import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";

class RequireAnon extends React.Component {

    static propTypes = {
        authToken: PropTypes.string, // Redux identity state - may be null
    };

    render() {
        return !this.props.authToken
            ? <React.Fragment>{this.props.children}</React.Fragment>
            : <React.Fragment/>
    }
}

const mapReduxStateToProps = (state) => ({
    authToken: state.identity.authToken
});

const mapReduxDispatchToProps = (dispatch) => ({

});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(RequireAnon);