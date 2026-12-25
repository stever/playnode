import React from "react";
import * as PropTypes from "prop-types";
import MenuItem from "@material-ui/core/MenuItem";
import LogoutIcon from "mdi-material-ui/LogoutVariant";
import {logout} from "../../redux/actions/identity";
import {connect} from "react-redux";
import withStyles from "@material-ui/core/styles/withStyles";

class LogoutMenuItem extends React.Component {

    static propTypes = {
        onLogout: PropTypes.func.isRequired, // Redux identity action
        classes: PropTypes.object.isRequired, // withStyles
    };

    render() {
        return (
            <React.Fragment>
                <MenuItem onClick={() => this.props.onLogout()}>
                    <LogoutIcon className={this.props.classes.leftIcon}/>
                    Logout
                </MenuItem>
            </React.Fragment>
        )
    }
}

const styles = theme => ({
    leftIcon: {
        marginRight: theme.spacing(1)
    }
});

const mapReduxStateToProps = (state) => ({

});

const mapReduxDispatchToProps = (dispatch) => ({
    onLogout: () => dispatch(logout()),
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(withStyles(styles)(LogoutMenuItem));