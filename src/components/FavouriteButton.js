import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import StarIcon from "@material-ui/icons/Star";
import StarBorderIcon from "@material-ui/icons/StarBorder";
import {openLogin} from "../redux/actions/identity";
import {setFavourite} from "../redux/actions/visuals";

/**
 * Star for adding and removing a preset from the user's favourites. Asks for login first if needed.
 */
class FavouriteButton extends React.Component {

    static propTypes = {
        presetID: PropTypes.number.isRequired, // React component attribute
        size: PropTypes.number.isRequired, // React component attribute
        authToken: PropTypes.string, // Redux identity state - may be null
        favourites: PropTypes.array.isRequired, // Redux visuals state
        onOpenLogin: PropTypes.func.isRequired, // Redux identity action
        onSetFavourite: PropTypes.func.isRequired, // Redux visuals action
    };

    render() {
        const isFavourite = this.isFavourite();
        const Icon = isFavourite ? StarIcon : StarBorderIcon;
        const title = isFavourite ? "Remove from favourites" : "Add to favourites";
        return (
            <button type="button"
                    className={`favourite-button needs-login ${isFavourite ? 'favourite' : ''}`}
                    title={title}
                    aria-label={title}
                    aria-pressed={isFavourite}
                    onClick={() => this.handleClick()}>
                <Icon style={{width: this.props.size, height: this.props.size, display: "block"}}/>
            </button>
        );
    }

    isFavourite() {
        return this.props.favourites.includes(this.props.presetID);
    }

    handleClick() {
        if (!this.props.authToken) {
            this.props.onOpenLogin();
            return;
        }

        this.props.onSetFavourite(this.props.presetID, !this.isFavourite());
    }
}

const mapReduxStateToProps = (state) => ({
    authToken: state.identity.authToken,
    favourites: state.visuals.favourites,
});

const mapReduxDispatchToProps = (dispatch) => ({
    onOpenLogin: () => dispatch(openLogin()),
    onSetFavourite: (id, isFavourite) => dispatch(setFavourite(id, isFavourite)),
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(FavouriteButton);
