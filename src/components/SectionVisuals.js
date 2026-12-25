import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import Button from "@material-ui/core/Button";
import Dialog from "@material-ui/core/Dialog";
import DialogActions from "@material-ui/core/DialogActions";
import DialogContent from "@material-ui/core/DialogContent";
import DialogTitle from "@material-ui/core/DialogTitle";
import CloseIcon from "@material-ui/icons/Close";
import axios from "axios";
import {showPreset} from "../redux/actions/visuals";
import engine from "../engine";

// Chooses the visuals for one section of a track: the one showing now, or any of the user's favourites.
// When the section plays, its visuals are shown in order, each for an equal share of the section's bars.
class SectionVisuals extends React.Component {

    static propTypes = {
        url: PropTypes.string.isRequired, // React component attribute: the track
        section: PropTypes.object.isRequired, // React component attribute: {name, bars}
        number: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired, // React component attribute: which section
        onClose: PropTypes.func.isRequired, // React component attribute
        currentPresetID: PropTypes.number, // Redux visuals state - may be null
        currentPresetName: PropTypes.string, // Redux visuals state - may be null
        isRendering: PropTypes.bool.isRequired, // Redux visuals state
        authToken: PropTypes.string, // Redux identity state - may be null
        favouriteIDs: PropTypes.array.isRequired, // Redux visuals state - the user's favourite presets
        onShowPreset: PropTypes.func.isRequired, // Redux visuals action
    };

    state = {
        favourites: null, // The user's favourite presets as {id, name}. Null until fetched.
    };

    render() {
        const {url, section, number, currentPresetID, currentPresetName, isRendering} = this.props;
        const list = engine.getVisuals(url, number);
        const canAdd = isRendering && currentPresetID != null && currentPresetName != null
            && !list.some((visual) => visual.id === currentPresetID);

        return (
            <Dialog open onClose={this.props.onClose} maxWidth="sm" fullWidth aria-labelledby="section-visuals-title">
                <DialogTitle id="section-visuals-title">Visuals for "{section.name}"</DialogTitle>
                <DialogContent className="section-visuals">
                    {list.length === 0 &&
                    <p className="dim">
                        None chosen: while this section plays, the visuals change by themselves as usual.
                    </p>
                    }
                    {list.length > 0 &&
                    <React.Fragment>
                        <p className="dim">{this.describe(list.length, section.bars)}</p>
                        <ol>
                            {list.map((visual, i) =>
                                <li key={visual.id} className={visual.id === currentPresetID ? "showing" : ""}>
                                    <span className="name ellipsis" title="Show this visual"
                                          onClick={() => this.props.onShowPreset(visual.id)}>
                                        {visual.name}
                                    </span>
                                    <span className="remove" title="Take this visual off the section" role="button"
                                          onClick={() => this.set(list.filter((_, n) => n !== i))}>
                                        <CloseIcon style={{width: "16px", height: "16px"}}/>
                                    </span>
                                </li>
                            )}
                        </ol>
                    </React.Fragment>
                    }
                    <p className="now">
                        {isRendering && currentPresetName
                            ? <span>Showing now: <b>{currentPresetName}</b></span>
                            : <span>Play the track to see a visual and add it.</span>
                        }
                    </p>
                    <h3>Or pick from your favourites</h3>
                    {this.renderFavourites(list)}
                </DialogContent>
                <DialogActions>
                    <Button color="primary" variant="contained" disabled={!canAdd}
                            onClick={() => this.set(list.concat({id: currentPresetID, name: currentPresetName}))}>
                        Add the one showing now
                    </Button>
                    <Button onClick={this.props.onClose}>Done</Button>
                </DialogActions>
            </Dialog>
        );
    }

    renderFavourites(list) {
        const {favourites} = this.state;

        if (!this.props.authToken) {
            return <p className="dim">Log in to keep favourites and pick from them here.</p>;
        }

        if (favourites == null) {
            return <p className="dim">Loading…</p>;
        }

        const others = favourites.filter((favourite) => !list.some((visual) => visual.id === favourite.id));

        if (favourites.length === 0) {
            return <p className="dim">You have no favourites yet. Press the star beside a visual's name to keep it.</p>;
        }

        if (others.length === 0) {
            return <p className="dim">All of your favourites are on this section.</p>;
        }

        return (
            <div className="favourites">
                {others.map((favourite) =>
                    <div key={favourite.id} title="Add this visual to the section and show it"
                         onClick={() => {
                             this.set(list.concat(favourite));
                             this.props.onShowPreset(favourite.id);
                         }}>
                        {favourite.name}
                    </div>
                )}
            </div>
        );
    }

    componentDidMount() {
        this.fetchFavourites();
    }

    componentDidUpdate(prevProps) {
        if (this.props.favouriteIDs !== prevProps.favouriteIDs || this.props.authToken !== prevProps.authToken) {
            this.fetchFavourites();
        }
    }

    fetchFavourites() {
        // The names of the user's favourite presets, in order of name.
        const {authToken} = this.props;
        if (!authToken) return;

        axios.post('/api/presets', {offset: 0, limit: 200, orderBy: 'name', order: 'asc', favouritesOnly: true},
            {headers: {'Authorization': `Bearer ${authToken}`}}).then((response) => {
            const {columns, rows} = response.data.presets;
            const id = columns.indexOf('id'), name = columns.indexOf('name');
            this.setState({favourites: rows.map((row) => ({id: row[id], name: row[name]}))});
        }).catch((error) => {
            console.error('Unable to get the favourite presets:', error);
            this.setState({favourites: []});
        });
    }

    set(list) {
        engine.setVisuals(this.props.url, this.props.number, list);
        this.forceUpdate();
    }

    describe(count, bars) {
        if (count === 1) return `Shown for the whole section (${bars} bars).`;
        const each = bars / count;
        const length = Number.isInteger(each) ? `${each}` : `about ${each.toFixed(1)}`;
        return `Shown in this order, each for an equal share of the section: ${length} of its ${bars} bars.`;
    }
}

const mapReduxStateToProps = (state) => ({
    currentPresetID: state.visuals.currentPresetID,
    currentPresetName: state.visuals.currentPresetName,
    isRendering: state.visuals.isRendering,
    authToken: state.identity.authToken,
    favouriteIDs: state.visuals.favourites,
});

const mapReduxDispatchToProps = (dispatch) => ({
    onShowPreset: (id) => dispatch(showPreset(id)),
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(SectionVisuals);
