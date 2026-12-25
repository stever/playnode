import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import axios from "axios";
import Avatar from "@material-ui/core/Avatar";
import Button from "@material-ui/core/Button";
import Dialog from "@material-ui/core/Dialog";
import FormControl from "@material-ui/core/FormControl";
import Input from "@material-ui/core/Input";
import InputLabel from "@material-ui/core/InputLabel";
import LockOutlinedIcon from "@material-ui/icons/LockOutlined";
import Typography from "@material-ui/core/Typography";
import withStyles from "@material-ui/core/styles/withStyles";
import {cancelLoginCode, openLogin, receivedAuthToken} from "../redux/actions/identity";

/**
 * The second step of logging in, for a user who has turned it on (see TwoStep). Their link or password was
 * good and answered a challenge in place of a login; the challenge and a code from their authenticator
 * app, or one of their recovery codes, answer the login.
 */
class LoginCode extends React.Component {

    static propTypes = {
        classes: PropTypes.object.isRequired, // withStyles
        loginCode: PropTypes.object, // Redux identity state - {challenge, remember}, or null
        onReceivedAuthToken: PropTypes.func.isRequired, // Redux identity action
        onCancel: PropTypes.func.isRequired, // Redux identity action
        onOpenLogin: PropTypes.func.isRequired, // Redux identity action
    };

    state = {
        code: "",
        sending: false,
        failed: null, // "code", "wait", "gone" (the challenge is no longer good) or "server".
    };

    render() {
        const {classes, loginCode} = this.props;
        const {code, sending, failed} = this.state;
        const gone = failed === "gone";

        return (
            <Dialog open={!!loginCode} onClose={() => this.props.onCancel()} maxWidth="xs" fullWidth aria-labelledby="login-code-title">
                <div className={classes.content}>
                    <Avatar className={classes.avatar}>
                        <LockOutlinedIcon/>
                    </Avatar>
                    <Typography id="login-code-title" component="h1" variant="h5">
                        {gone ? "Start again" : "Enter your code"}
                    </Typography>
                    {gone ?
                        <div className={classes.form}>
                            <Typography className={classes.words}>
                                That took too long: a code is waited for for ten minutes. Log in again to be asked for one.
                            </Typography>
                            <Button fullWidth variant="contained" color="primary" className={classes.submit}
                                    onClick={() => this.props.onOpenLogin()}>
                                Log in again
                            </Button>
                        </div>
                        :
                        <form className={classes.form} method="post" onSubmit={(e) => this.handleSubmit(e)}>
                            <Typography className={classes.words} variant="body2">
                                Your account asks for a second step. Enter the six-digit code from your authenticator
                                app, or one of your recovery codes.
                            </Typography>
                            <FormControl margin="normal" required fullWidth>
                                <InputLabel htmlFor="login-code">Code</InputLabel>
                                <Input id="login-code" name="code" type="text" autoComplete="one-time-code" autoFocus
                                       inputProps={{inputMode: "text", maxLength: 20, autoCapitalize: "off", spellCheck: false}}
                                       value={code} onChange={(e) => this.setState({code: e.target.value, failed: null})}/>
                            </FormControl>
                            {failed &&
                            <Typography className={classes.words} variant="body2" color="error" role="alert">
                                {failed === "code" ? "That code is not right, or has been used. Codes change every half minute: try the one showing now."
                                    : failed === "wait" ? "Too many codes have been tried. Wait a quarter of an hour, then try again."
                                        : "Something went wrong. Try again in a moment."}
                            </Typography>}
                            <Button type="submit" fullWidth variant="contained" color="primary" disabled={sending || !code.trim()}
                                    className={classes.submit}>
                                Log in
                            </Button>
                        </form>}
                </div>
            </Dialog>
        );
    }

    handleSubmit(e) {
        e.preventDefault();
        const {loginCode} = this.props;
        const code = this.state.code.trim();
        if (!loginCode || !code) return;

        this.setState({sending: true, failed: null});
        axios.post('/login/otp', {challenge: loginCode.challenge, code}).then((response) => {
            this.setState({sending: false, code: ""});
            this.props.onReceivedAuthToken(response.data, loginCode.remember);
        }).catch((error) => {
            const status = error.response && error.response.status;
            this.setState({
                sending: false, code: "",
                failed: status === 400 ? "code" : status === 429 ? "wait" : status === 401 ? "gone" : "server",
            });
        });
    }

    componentDidUpdate(prevProps) {
        if (prevProps.loginCode !== this.props.loginCode && this.props.loginCode) {
            // A new challenge starts with nothing typed and nothing wrong.
            this.setState({code: "", sending: false, failed: null});
        }
    }
}

const styles = theme => ({
    content: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: `${theme.spacing(2)}px ${theme.spacing(3)}px ${theme.spacing(3)}px`,
    },
    avatar: {
        margin: theme.spacing(1),
        backgroundColor: theme.palette.secondary.main,
    },
    form: {
        width: '100%',
        marginTop: theme.spacing(1),
    },
    submit: {
        marginTop: theme.spacing(3),
    },
    words: {
        marginTop: theme.spacing(2),
    },
});

const mapReduxStateToProps = (state) => ({
    loginCode: state.identity.loginCode,
});

const mapReduxDispatchToProps = (dispatch) => ({
    onReceivedAuthToken: (authToken, remember) => dispatch(receivedAuthToken(authToken, remember)),
    onCancel: () => dispatch(cancelLoginCode()),
    onOpenLogin: () => dispatch(openLogin()),
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(withStyles(styles)(LoginCode));
