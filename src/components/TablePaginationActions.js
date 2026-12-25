import React from "react";
import * as PropTypes from "prop-types";
import {withStyles} from "@material-ui/core";
import IconButton from "@material-ui/core/IconButton";
import FirstPageIcon from "@material-ui/icons/FirstPage";
import KeyboardArrowLeft from "@material-ui/icons/KeyboardArrowLeft";
import KeyboardArrowRight from "@material-ui/icons/KeyboardArrowRight";
import LastPageIcon from "@material-ui/icons/LastPage";

class TablePaginationActions extends React.Component {

    static propTypes = {
        count: PropTypes.number.isRequired, // React component attribute
        onPageChange: PropTypes.func.isRequired, // React component attribute
        page: PropTypes.number.isRequired, // React component attribute
        rowsPerPage: PropTypes.number.isRequired, // React component attribute
        classes: PropTypes.object.isRequired, // withStyles
    };

    render() {
        const changePage = this.props.onPageChange;
        const disableFirst = this.props.page === 0;
        const disablePrev = this.props.page === 0;
        const lastPageNum = Math.ceil(this.props.count / this.props.rowsPerPage) - 1;
        const disableNext = this.props.page >= lastPageNum;
        return (
            <div className={this.props.classes.root}>
                <IconButton onClick={e => changePage(e, 0)} disabled={disableFirst}>
                    <FirstPageIcon/>
                </IconButton>
                <IconButton onClick={e => changePage(e, this.props.page - 1)} disabled={disablePrev}>
                    <KeyboardArrowLeft/>
                </IconButton>
                <IconButton onClick={e => changePage(e, this.props.page + 1)} disabled={disableNext}>
                    <KeyboardArrowRight/>
                </IconButton>
                <IconButton onClick={e => changePage(e, lastPageNum)} disabled={disableNext}>
                    <LastPageIcon/>
                </IconButton>
            </div>
        );
    }
}

const styles = theme => ({
    root: {
        flexShrink: 0,
        color: theme.palette.text.secondary,
        marginLeft: theme.spacing(2.5),
    },
});

export default withStyles(styles)(TablePaginationActions);