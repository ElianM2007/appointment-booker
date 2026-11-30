/**
 * dom.js: the ONLY way this app builds DOM nodes.
 * Everything goes through createElement + textContent / setAttribute,
 * so user text can never be parsed as HTML (no innerHTML, ever).
 * ES modules always run in strict mode; the directive below is kept to make that explicit.
 */
'use strict';

/**
 * Create an element.
 * @param {string} tag
 * @param {Object} [attrs]  plain attributes, plus `text` (textContent) and `dataset`
 * @param {...(Node|string)} children  strings become text nodes, never HTML
 */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    if (key.toLowerCase().startsWith('on')) {
      throw new Error(`Inline event handler "${key}" is not allowed. Use event delegation.`);
    }
    if (key === 'text') node.textContent = String(value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  node.append(...children);
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Same as el(), but for SVG elements (used by the revenue chart).
 * Sizes and positions are plain attributes (x, y, width, height), never inline styles.
 */
export function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    if (key.toLowerCase().startsWith('on')) {
      throw new Error(`Inline event handler "${key}" is not allowed. Use event delegation.`);
    }
    if (key === 'text') node.textContent = String(value);
    else node.setAttribute(key, String(value));
  }
  node.append(...children);
  return node;
}

/** Remove every child of a node. */
export function clear(node) {
  node.replaceChildren();
}

/** Look up an element by id and fail loudly if the markup is missing it. */
export function byId(id) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node;
}

/** Put the business name from config into every [data-business-name] element. */
export function applyBusinessName(name) {
  for (const node of document.querySelectorAll('[data-business-name]')) {
    node.textContent = name;
  }
}
