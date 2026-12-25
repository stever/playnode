import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {Redirect} from "react-router-dom";
import {openLogin} from "../redux/actions/identity";

/**
 * Opens the login dialog over the home page. Used for links to the old login page.
 */
class OpenLogin extends React.Component {

    static propTypes = {
        onOpenLogin: PropTypes.func.isRequired, // Redux identity action
    };

    render() {
        return <Redirect to="/"/>;
    }

    componentDidMount() {
        this.props.onOpenLogin();
    }
}

const mapReduxStateToProps = (state) => ({});

const mapReduxDispatchToProps = (dispatch) => ({
    onOpenLogin: () => dispatch(openLogin()),
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(OpenLogin);
