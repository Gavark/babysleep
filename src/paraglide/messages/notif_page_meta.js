/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Notif_Page_MetaInputs */

const fr_notif_page_meta = /** @type {(inputs: Notif_Page_MetaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Les appareils abonnés reçoivent une notification quand la fenêtre d'éveil d'un bébé est dépassée, ou quand une sieste est en cours depuis plus de 4 h.`)
};

const en_notif_page_meta = /** @type {(inputs: Notif_Page_MetaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Subscribed devices receive a push when a baby's wake window expires, or when a nap has been running for more than 4 h.`)
};

/**
* | output |
* | --- |
* | "Subscribed devices receive a push when a baby's wake window expires, or when a nap has been running for more than 4 h." |
*
* @param {Notif_Page_MetaInputs} inputs
* @param {{ locale?: "fr" | "en" }} options
* @returns {LocalizedString}
*/
export const notif_page_meta = /** @type {((inputs?: Notif_Page_MetaInputs, options?: { locale?: "fr" | "en" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notif_Page_MetaInputs, { locale?: "fr" | "en" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "en") return en_notif_page_meta(inputs)
	return fr_notif_page_meta(inputs)
});