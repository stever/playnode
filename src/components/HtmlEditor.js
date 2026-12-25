import React from "react";
import * as PropTypes from "prop-types";
import {EditorView, basicSetup} from "codemirror";
import {EditorState} from "@codemirror/state";
import {html} from "@codemirror/lang-html";
import {css} from "@codemirror/lang-css";
import {oneDark} from "@codemirror/theme-one-dark";

// A box for writing HTML (or CSS) in, with the colours, line numbers and help of a code editor (CodeMirror).
// What is in it is the page's to keep: it is given as `value` and every change is told to `onChange`.
export default class HtmlEditor extends React.Component {

    static propTypes = {
        value: PropTypes.string.isRequired,
        onChange: PropTypes.func.isRequired,
        ariaLabel: PropTypes.string,
        language: PropTypes.oneOf(["html", "css"]), // HTML unless said.
    };

    holder = React.createRef();

    render() {
        return <div className="html-editor" ref={this.holder}/>;
    }

    componentDidMount() {
        this.view = new EditorView({
            parent: this.holder.current,
            state: EditorState.create({
                doc: this.props.value,
                extensions: [
                    basicSetup,
                    this.props.language === "css" ? css() : html(),
                    oneDark,
                    EditorView.lineWrapping,
                    EditorView.contentAttributes.of({"aria-label": this.props.ariaLabel || "HTML"}),
                    EditorView.updateListener.of((update) => {
                        if (update.docChanged) this.props.onChange(update.state.doc.toString());
                    }),
                ],
            }),
        });
    }

    componentDidUpdate() {
        // What is shown is made what the page says, when the page changes it (put back, or saved and tidied).
        const shown = this.view.state.doc.toString();
        if (shown !== this.props.value) {
            this.view.dispatch({changes: {from: 0, to: shown.length, insert: this.props.value}});
        }
    }

    componentWillUnmount() {
        this.view.destroy();
    }
}
