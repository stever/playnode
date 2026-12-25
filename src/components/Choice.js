import React from "react";
import ReactDOM from "react-dom";
import * as PropTypes from "prop-types";

// A list to choose one thing from, drawn by the page in its own style (a browser's own dropdown cannot be
// styled once it is open). The list is put on the page's body, over everything, so that a panel that
// clips what is in it does not clip the list; it opens upwards where there is no room below.
//
// Keys: Enter, space or the down arrow open it; up and down move; Enter chooses; Escape closes.
export default class Choice extends React.Component {

    static propTypes = {
        value: PropTypes.any,
        options: PropTypes.array.isRequired, // [{value, label, disabled}, ...]
        onChange: PropTypes.func.isRequired,
        disabled: PropTypes.bool,
        title: PropTypes.string,
        ariaLabel: PropTypes.string,
        className: PropTypes.string,
    };

    state = {open: false, at: -1, place: null};
    button = React.createRef();
    list = React.createRef();

    componentWillUnmount() {
        this.listen(false);
    }

    listen(on) {
        const change = on ? "addEventListener" : "removeEventListener";
        document[change]("pointerdown", this.handleOutside, true);
        window[change]("resize", this.close);
        window[change]("scroll", this.handleScroll, true);
        window[change]("blur", this.close);
    }

    open() {
        if (this.props.disabled || this.state.open) return;
        const box = this.button.current.getBoundingClientRect();
        const rows = Math.min(this.props.options.length, 10);
        const height = rows * 28 + 12; // With its padding and edge.
        const below = window.innerHeight - box.bottom;
        const up = below < height + 8 && box.top > below;
        this.setState({
            open: true,
            at: this.props.options.findIndex((option) => option.value === this.props.value),
            place: {left: box.left, width: box.width, ...(up ? {bottom: window.innerHeight - box.top + 4} : {top: box.bottom + 4}),
                maxHeight: Math.max(84, Math.min(height, (up ? box.top : below) - 12))},
        }, () => {
            const chosen = this.list.current && this.list.current.querySelector(".chosen");
            if (chosen) chosen.scrollIntoView({block: "nearest"});
        });
        this.listen(true);
    }

    close = () => {
        if (!this.state.open) return;
        this.listen(false);
        this.setState({open: false});
    };

    handleOutside = (e) => {
        if (this.button.current && this.button.current.contains(e.target)) return;
        if (this.list.current && this.list.current.contains(e.target)) return;
        this.close();
    };

    handleScroll = (e) => {
        // The list's own scrolling is not the page moving under it.
        if (this.list.current && this.list.current.contains(e.target)) return;
        this.close();
    };

    choose(option) {
        if (!option || option.disabled) return;
        this.close();
        if (option.value !== this.props.value) this.props.onChange(option.value);
    }

    move(by) {
        const {options} = this.props;
        let at = this.state.at;
        for (let n = 0; n < options.length; n++) {
            at = Math.min(Math.max(at + by, 0), options.length - 1);
            if (!options[at].disabled) break;
        }
        if (options[at] && !options[at].disabled) {
            this.setState({at}, () => {
                const row = this.list.current && this.list.current.children[at];
                if (row) row.scrollIntoView({block: "nearest"});
            });
        }
    }

    handleKey = (e) => {
        if (!this.state.open) {
            if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                e.stopPropagation();
                this.open();
            }
            return;
        }

        if (e.key === "Escape" || e.key === "Tab") this.close();
        else if (e.key === "ArrowDown") this.move(1);
        else if (e.key === "ArrowUp") this.move(-1);
        else if (e.key === "Enter" || e.key === " ") this.choose(this.props.options[this.state.at]);
        else return;
        if (e.key !== "Tab") e.preventDefault();
        e.stopPropagation();
    };

    render() {
        const {value, options, disabled, title, ariaLabel, className} = this.props;
        const {open, at, place} = this.state;
        const chosen = options.find((option) => option.value === value);

        return (
            <React.Fragment>
                <button type="button" ref={this.button}
                        className={"choice" + (open ? " open" : "") + (className ? " " + className : "")}
                        disabled={disabled} title={open ? undefined : title}
                        aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open}
                        onClick={() => (open ? this.close() : this.open())}
                        onKeyDown={this.handleKey}>
                    <span className="choice-label">{chosen ? chosen.label : "\u00a0"}</span>
                    <svg className="choice-arrow" viewBox="0 0 10 6" width="10" height="6" aria-hidden="true">
                        <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5"/>
                    </svg>
                </button>
                {open && ReactDOM.createPortal(
                    <div className="choice-list" role="listbox" ref={this.list} aria-label={ariaLabel}
                         style={{...place, minWidth: place.width, width: undefined}}>
                        {options.map((option, i) =>
                            <div key={String(option.value)} role="option" aria-selected={option.value === value}
                                 aria-disabled={!!option.disabled}
                                 className={"choice-option" + (option.value === value ? " chosen" : "")
                                     + (i === at ? " at" : "") + (option.disabled ? " disabled" : "")}
                                 onPointerEnter={() => { if (!option.disabled) this.setState({at: i}); }}
                                 onClick={() => this.choose(option)}>
                                {option.label}
                            </div>
                        )}
                    </div>,
                    document.body
                )}
            </React.Fragment>
        );
    }
}
