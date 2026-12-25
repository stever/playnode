import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {withStyles} from "@material-ui/core";
import Button from "@material-ui/core/Button";
import ButtonGroup from "@material-ui/core/ButtonGroup";
import ClickAwayListener from "@material-ui/core/ClickAwayListener";
import FormControlLabel from "@material-ui/core/FormControlLabel";
import Input from "@material-ui/core/Input";
import Paper from "@material-ui/core/Paper";
import Switch from "@material-ui/core/Switch";
import Table from "@material-ui/core/Table";
import TableBody from "@material-ui/core/TableBody";
import TableCell from "@material-ui/core/TableCell";
import TableHead from "@material-ui/core/TableHead";
import TableRow from "@material-ui/core/TableRow";
import TableFooter from "@material-ui/core/TableFooter";
import TablePagination from "@material-ui/core/TablePagination";
import TableSortLabel from "@material-ui/core/TableSortLabel";
import FavouriteButton from "./FavouriteButton";
import TablePaginationActions from "./TablePaginationActions";
import {openLogin} from "../redux/actions/identity";
import {
    changePreset,
    disableAutoPresetChange,
    enableAutoPresetChange,
    getPresetsList,
    setFavouritesOnly,
    setPresetsSearch,
} from "../redux/actions/visuals";

const PAGING_LIMIT_DEFAULT = 10;

class Settings extends React.Component {

    static propTypes = {
        classes: PropTypes.object.isRequired, // withStyles
        onClose: PropTypes.func.isRequired, // React component attribute
        closing: PropTypes.bool, // React component attribute: true while it fades away
        front: PropTypes.bool, // React component attribute: whether it lies over the mixer, having been opened after it
        authToken: PropTypes.string, // Redux identity state - may be null
        loginOpen: PropTypes.bool.isRequired, // Redux identity state
        autoPresetChange: PropTypes.bool.isRequired, // Redux visuals state
        visualsOff: PropTypes.bool.isRequired, // Redux visuals state
        favouritesOnly: PropTypes.bool.isRequired, // Redux visuals state
        presetsSearch: PropTypes.string.isRequired, // Redux visuals state
        presetsList: PropTypes.object, // Redux visuals state - may be null
        presetsPosition: PropTypes.object, // Redux visuals state - may be null
        currentPresetID: PropTypes.number, // Redux visuals state - may be null
        onOpenLogin: PropTypes.func.isRequired, // Redux identity action
        onSetAutoPresetChange: PropTypes.func.isRequired, // Redux visuals action
        onSetFavouritesOnly: PropTypes.func.isRequired, // Redux visuals action
        onSetPresetsSearch: PropTypes.func.isRequired, // Redux visuals action
        onGetPresetsList: PropTypes.func.isRequired, // Redux visuals action
        onChangePreset: PropTypes.func.isRequired, // Redux visuals action
    };

    ref = React.createRef();

    componentDidMount() {
        document.addEventListener('keydown', this.handleKeyDown);
        this.ref.current.focus();

        if (!this.props.presetsList) {
            // Open the list where it was left, also after the page has been loaded again.
            const {offset, limit, orderBy, order} = this.props.presetsPosition || {};
            this.props.onGetPresetsList(offset || 0, limit || PAGING_LIMIT_DEFAULT, orderBy || "name", order || "asc");
        }
    }

    componentWillUnmount() {
        document.removeEventListener('keydown', this.handleKeyDown);
    }

    handleKeyDown = (e) => {
        if (e.key === 'Escape' && !this.props.loginOpen) {
            this.props.onClose();
        }
    };

    handleClickAway = (e) => {
        // The login dialog can be opened from here, so stay open behind it.
        if (this.props.loginOpen || e.target.closest('.MuiDialog-root')) {
            return;
        }

        // Stay open for the player bar: play and pause, the visuals modes and the buttons for the current
        // preset are all useful while the list is open. The settings button there closes the popup itself.
        // NOTE: The icon that was pressed may have been replaced by now (play becomes pause), so look at the
        // path the click took and not at where the icon is in the page.
        // And for the mixer, which may be open beside it.
        const inPlayer = e.composedPath().some((element) =>
            element.classList?.contains('page-player') || element.classList?.contains('mix-panel'));
        if (!inPlayer) {
            this.props.onClose();
        }
    };

    handleFavouritesClick() {
        if (!this.props.authToken) {
            this.props.onOpenLogin();
            return;
        }

        this.props.onSetFavouritesOnly(true);
    }

    render() {
        const {classes, autoPresetChange, favouritesOnly, presetsList} = this.props;

        return (
            <ClickAwayListener onClickAway={this.handleClickAway}>
                <Paper className={`settings ${classes.popup}${this.props.closing ? " closing" : ""}`}
                       style={{zIndex: this.props.front ? 5 : 1}}
                       role="dialog"
                       aria-label="Visualiser settings"
                       tabIndex={-1}
                       ref={this.ref}>
                    <div className={classes.options}>
                        <ButtonGroup size="small" aria-label="Presets to use" className={`${classes.choice} needs-login`}>
                            <Button variant={favouritesOnly ? "outlined" : "contained"}
                                    color={favouritesOnly ? "default" : "primary"}
                                    aria-pressed={!favouritesOnly}
                                    onClick={() => this.props.onSetFavouritesOnly(false)}>
                                Everything
                            </Button>
                            <Button variant={favouritesOnly ? "contained" : "outlined"}
                                    color={favouritesOnly ? "primary" : "default"}
                                    aria-pressed={favouritesOnly}
                                    onClick={() => this.handleFavouritesClick()}>
                                My favourites
                            </Button>
                        </ButtonGroup>
                        <FormControlLabel
                            label="Change automatically"
                            control={
                                <Switch size="small"
                                        checked={autoPresetChange}
                                        onChange={e => this.props.onSetAutoPresetChange(e.target.checked)}/>
                            }
                        />
                    </div>
                    {this.props.visualsOff &&
                    <div className={classes.message}>Visuals are turned off.</div>
                    }
                    <div className={classes.search}>
                        <Input type="search"
                               fullWidth
                               placeholder="Search presets"
                               inputProps={{"aria-label": "Search presets"}}
                               value={this.props.presetsSearch}
                               onChange={e => this.props.onSetPresetsSearch(e.target.value)}/>
                    </div>
                    {presetsList && presetsList.totalRows === 0 &&
                    <div className={classes.message}>{this.getEmptyMessage()}</div>
                    }
                    {presetsList && presetsList.totalRows > 0 && this.renderPresetsTable(presetsList)}
                </Paper>
            </ClickAwayListener>
        );
    }

    getEmptyMessage() {
        if (this.props.presetsSearch.trim()) {
            return "No presets match your search.";
        }

        return "You have no favourites yet, so all presets are used. Press the star next to a preset to add it.";
    }

    renderPresetsTable(item) {
        const {classes, currentPresetID, onChangePreset, onGetPresetsList} = this.props;
        const {totalRows, offset, limit, orderBy, order, presets} = item;

        return (
            <Table className={classes.dataTable} size="small">
                <TableHead>
                    <TableRow>
                        <TableCell>
                            <TableSortLabel
                                active={orderBy === "name"}
                                direction={order}
                                onClick={() => onGetPresetsList(
                                    0, limit, "name", orderBy === "name" && order === "asc" ? "desc" : "asc")}
                            >
                                Visualiser Preset Name
                            </TableSortLabel>
                        </TableCell>
                    </TableRow>
                </TableHead>
                <TableBody>
                    {presets.rows.map(([id, name]) =>
                        <TableRow key={id}>
                            <TableCell className={classes.cell}>
                                <FavouriteButton presetID={id} size={18}/>
                                <a onClick={() => onChangePreset(id)}
                                   className={id === currentPresetID ? "active" : ""}
                                   title={name}>{name}</a>
                            </TableCell>
                        </TableRow>
                    )}
                </TableBody>
                <TableFooter>
                    <TableRow>
                        <TablePagination
                            className={classes.paging}
                            rowsPerPageOptions={[5, 10, 25, 50]}
                            colSpan={1}
                            count={totalRows}
                            rowsPerPage={limit}
                            page={offset / limit}
                            SelectProps={{native: true}}
                            onPageChange={(e, newPage) => {
                                onGetPresetsList(newPage * limit, limit, orderBy, order);
                            }}
                            onRowsPerPageChange={e => {
                                onGetPresetsList(0, parseInt(e.target.value), orderBy, order);
                            }}
                            ActionsComponent={TablePaginationActions}
                        />
                    </TableRow>
                </TableFooter>
            </Table>
        );
    }
}

const mapReduxStateToProps = (state) => ({
    authToken: state.identity.authToken,
    loginOpen: state.identity.loginOpen,
    autoPresetChange: state.visuals.autoPresetChange,
    visualsOff: state.visuals.visualsOff,
    favouritesOnly: state.visuals.favouritesOnly,
    presetsSearch: state.visuals.presetsSearch,
    presetsList: state.visuals.presetsList,
    presetsPosition: state.visuals.presetsPosition,
    currentPresetID: state.visuals.currentPresetID,
});

const mapReduxDispatchToProps = (dispatch) => ({
    onOpenLogin: () => dispatch(openLogin()),
    onSetAutoPresetChange: (enabled) => dispatch(enabled ? enableAutoPresetChange() : disableAutoPresetChange()),
    onSetFavouritesOnly: (favouritesOnly) => dispatch(setFavouritesOnly(favouritesOnly)),
    onSetPresetsSearch: (search) => dispatch(setPresetsSearch(search)),
    onGetPresetsList: (offset, limit, orderBy, order) => dispatch(getPresetsList(offset, limit, orderBy, order)),
    onChangePreset: (id) => dispatch(changePreset(id)),
});

const styles = theme => ({
    popup: {
        position: "fixed",
        right: "12px",
        bottom: "calc(var(--player-height) + 12px)", // NOTE: Sits above the player.
        width: "560px",
        maxWidth: "calc(100vw - 24px)",
        maxHeight: "calc(100vh - var(--player-height) - 24px)",
        overflowY: "auto",
        outline: "none",
        zIndex: 1,
    },
    options: {
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "12px 16px 4px",
    },
    choice: {
        // One frame around the pair, in the colour of the filled button, and no line between the two:
        // the outlined button has no edge on the side where the filled one is.
        "& .MuiButton-outlined": {
            borderColor: theme.palette.primary.main,
        },
        "& .MuiButton-outlined:not(:last-child)": {
            borderRightColor: "transparent",
        },
        "& .MuiButton-contained + .MuiButton-outlined": {
            borderLeftColor: "transparent",
        },
    },
    paging: {
        // The last row of the popup: no line under it.
        borderBottom: "none",
    },
    search: {
        padding: "4px 16px 12px",
    },
    message: {
        padding: "8px 16px 12px",
    },
    dataTable: {
        tableLayout: "fixed",
        whiteSpace: "nowrap"
    },
    cell: {
        overflow: "hidden",
        textOverflow: "ellipsis"
    },
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(withStyles(styles)(Settings));
