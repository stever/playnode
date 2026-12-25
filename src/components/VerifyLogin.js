import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {Redirect} from "react-router-dom";
import axios from "axios";
import Button from "@material-ui/core/Button";
import Spinner from "./Spinner";
import {needLoginCode, openLogin, receivedAuthToken} from "../redux/actions/identity";

// Tokens that this page has already sent, so that a link is not used twice if this is drawn twice.
const tried = {};

/**
 * Where a login link from an email leads. The link's token is sent to the server, which answers a login if
 * the link is good: it works once, and for a short while. A mail program that only fetches the link to look
 * at it never gets this far, so it does not use the link up.
 */
class VerifyLogin extends React.Component {

    static propTypes = {
        userInfo: PropTypes.object, // Redux identity state - may be null
        onReceivedAuthToken: PropTypes.func.isRequired, // Redux identity action
        onOpenLogin: PropTypes.func.isRequired, // Redux identity action
        onNeedLoginCode: PropTypes.func.isRequired, // Redux identity action
    };

    state = {
        failed: null, // "link" (used, too old or never given), "wait" or "server".
        done: false,
    };

    render() {
        if (this.state.done) {
            return <Redirect to="/"/>;
        }
        if (!this.state.failed) {
            return <Spinner/>;
        }
        return (
            <div className="page login-link">
                <h1>{this.state.failed === "link" ? "That link no longer works" : "You could not be logged in"}</h1>
                <p>
                    {this.state.failed === "link"
                        ? "A login link works once, and for 15 minutes. Asking for a new one also stops the earlier ones."
                        : this.state.failed === "wait"
                            ? "Too many links have been tried from here. Try again in a quarter of an hour."
                            : "Something went wrong. Try the link again in a moment."}
                </p>
                {this.state.failed === "link" &&
                <Button variant="contained" color="primary" onClick={() => this.props.onOpenLogin()}>
                    Email me a new link
                </Button>}
            </div>
        );
    }

    componentDidMount() {
        const token = new URLSearchParams(window.location.search).get("token");
        // The token is taken out of the address, so that it is not kept in the browser's history.
        window.history.replaceState(window.history.state, "", window.location.pathname);
        if (!token || tried[token]) {
            this.setState(this.props.userInfo ? {done: true} : {failed: "link"});
            return;
        }
        tried[token] = true;

        axios.post('/login/verify', {token}).then((response) => {
            // 202: the link was good, and the user has a second step. A code is asked for, over the front page.
            if (response.status === 202) {
                this.props.onNeedLoginCode(response.data.challenge, true);
            } else {
                this.props.onReceivedAuthToken(response.data, true);
            }
            this.setState({done: true});
        }).catch((error) => {
            const status = error.response && error.response.status;
            this.setState({failed: status === 401 ? "link" : status === 429 ? "wait" : "server"});
        });
    }
}

const mapReduxStateToProps = (state) => ({
    userInfo: state.identity.userInfo,
});

const mapReduxDispatchToProps = (dispatch) => ({
    onReceivedAuthToken: (authToken, remember) => dispatch(receivedAuthToken(authToken, remember)),
    onOpenLogin: () => dispatch(openLogin()),
    onNeedLoginCode: (challenge, remember) => dispatch(needLoginCode(challenge, remember)),
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(VerifyLogin);
