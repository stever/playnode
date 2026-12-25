import React from "react";
import * as PropTypes from "prop-types";
import {withStyles} from "@material-ui/core";

class ContentContainer extends React.Component {

    static propTypes = {
        classes: PropTypes.object.isRequired, // withStyles
        wide: PropTypes.bool, // React component attribute: use the width of the window
    };

    render() {
        return (
            <div className={this.props.wide ? this.props.classes.wideWrapper : this.props.classes.wrapper}>
                <div className={this.props.wide ? this.props.classes.wideMain : this.props.classes.main}>
                    {this.props.children}
                </div>
            </div>
        )
    }
}

const styles = theme => ({
    wrapper: {
        margin: "0 120px"
    },
    main: {
        maxWidth: "1040px",
        margin: "auto",
        paddingTop: "80px",
        paddingBottom: "84px"
    },
    // A page that fills the window, with narrower margins on a narrower one.
    wideWrapper: {
        margin: "0 clamp(12px, 4vw, 120px)"
    },
    wideMain: {
        maxWidth: "1680px",
        margin: "auto",
        paddingTop: "80px",
        paddingBottom: "84px"
    }
});

export default withStyles(styles)(ContentContainer);