<?php
/**
 * Emberwell - exported from Explainedit.
 *
 * Page sections are instances of the `explainedit/section` block. Each one's
 * markup lives in sections/<id>.html with {{slot.id}} placeholders; this file
 * fills them from the block's attributes (falling back to the exported
 * content in sections/manifest.json) on both the front end and in the editor
 * preview, so the two can never disagree.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/** The exported section catalog: labels, editable slots, and this client's content. */
function explainedit_manifest() {
	static $manifest = null;
	if ( null === $manifest ) {
		$path     = get_theme_file_path( 'sections/manifest.json' );
		$manifest = file_exists( $path ) ? json_decode( file_get_contents( $path ), true ) : array( 'order' => array(), 'sections' => array() );
	}
	return $manifest;
}

/** Raw section markup, placeholders unfilled. Cached per request. */
function explainedit_section_html( $id ) {
	static $cache = array();
	if ( ! isset( $cache[ $id ] ) ) {
		// $id arrives from a block attribute - never let it walk out of sections/.
		$safe         = preg_replace( '/[^a-z0-9_-]/i', '', (string) $id );
		$path         = get_theme_file_path( 'sections/' . $safe . '.html' );
		$cache[ $id ] = ( '' !== $safe && file_exists( $path ) ) ? file_get_contents( $path ) : '';
	}
	return $cache[ $id ];
}

/**
 * Escaping is per slot KIND, taken from the manifest - the same distinction
 * the generator makes. Text is escaped, rich text goes through wp_kses_post so
 * an editor can use <strong>/<em> without being able to inject a <script>, and
 * media slots are URL-escaped because they land in a src attribute.
 */
function explainedit_escape_slot( $value, $kind ) {
	switch ( $kind ) {
		case 'image':
		case 'logo':
		case 'video':
			return esc_url( $value );
		case 'richtext':
			return wp_kses_post( $value );
		default:
			return esc_html( $value );
	}
}

function explainedit_render_section( $attributes ) {
	$manifest = explainedit_manifest();
	$id       = isset( $attributes['sectionId'] ) ? $attributes['sectionId'] : '';

	if ( ! isset( $manifest['sections'][ $id ] ) ) {
		return '';
	}

	$section   = $manifest['sections'][ $id ];
	$html      = explainedit_section_html( $id );
	$overrides = isset( $attributes['values'] ) ? (array) $attributes['values'] : array();
	$values    = array_merge( (array) $section['defaults'], $overrides );

	$search  = array();
	$replace = array();
	foreach ( $section['slots'] as $slot ) {
		$value     = isset( $values[ $slot['id'] ] ) ? (string) $values[ $slot['id'] ] : '';
		$search[]  = '{{' . $slot['id'] . '}}';
		$replace[] = explainedit_escape_slot( $value, $slot['kind'] );
	}

	return str_replace( $search, $replace, $html );
}

function explainedit_setup() {
	add_theme_support( 'title-tag' );
	add_theme_support( 'post-thumbnails' );
	add_theme_support( 'responsive-embeds' );
	add_theme_support( 'html5', array( 'style', 'script' ) );
}
add_action( 'after_setup_theme', 'explainedit_setup' );

/**
 * enqueue_block_assets, not wp_enqueue_scripts, so the design's CSS loads in
 * the editor canvas too - otherwise every section would preview unstyled.
 */
function explainedit_styles() {
	wp_enqueue_style( 'explainedit-ext-0', 'https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@75..125,400..800&family=Newsreader:ital,opsz,wght@0,6..72,300..600;1,6..72,300..500&family=Space+Mono:ital,wght@0,400;0,700;1,400&display=swap', array(), null );
	wp_enqueue_style( 'explainedit-ext-1', 'https://fonts.googleapis.com/css2?family=Parisienne&display=swap', array(), null );
	wp_enqueue_style( 'explainedit-site', get_theme_file_uri( 'assets/site.css' ), array(), '1.0.0' );

	// Editor canvas only: the block editor cannot run the page's scripts, so
	// without this every animated section previews as an empty box.
	if ( is_admin() ) {
		wp_enqueue_style( 'explainedit-editor-css', get_theme_file_uri( 'assets/editor.css' ), array( 'explainedit-site' ), '1.0.0' );
	}
}
add_action( 'enqueue_block_assets', 'explainedit_styles' );

/**
 * The page's own behaviour, enqueued rather than left inline in a section.
 *
 * In the source document these scripts sit at the end of the body, which would
 * have put them inside the footer SECTION - one delete in the editor and every
 * reveal-animated element on the page stays invisible forever. Enqueued here
 * they survive any amount of content editing.
 */
function explainedit_scripts() {
	if ( is_admin() ) {
		return;
	}
	if ( file_exists( get_theme_file_path( 'assets/site.js' ) ) ) {
		wp_enqueue_script( 'explainedit-site-js', get_theme_file_uri( 'assets/site.js' ), array(), '1.0.0', true );
	}
	if ( file_exists( get_theme_file_path( 'assets/site.module.js' ) ) ) {
		wp_enqueue_script( 'explainedit-site-module', get_theme_file_uri( 'assets/site.module.js' ), array(), '1.0.0', true );
	}
}
add_action( 'wp_enqueue_scripts', 'explainedit_scripts' );

/** The module bundle must load as a module; classic scripts must not. */
function explainedit_module_type( $tag, $handle ) {
	if ( 'explainedit-site-module' === $handle ) {
		return str_replace( '<script ', '<script type="module" ', $tag );
	}
	return $tag;
}
add_filter( 'script_loader_tag', 'explainedit_module_type', 10, 2 );

/** Everything else the source <head> carried (preconnects, metas, inline scripts), verbatim. */
function explainedit_head_extras() {
	echo explainedit_section_html( 'head-extras' ); // phpcs:ignore WordPress.Security.EscapeOutput
}
add_action( 'wp_head', 'explainedit_head_extras' );

/** The source document's own <body> classes, which its CSS may select on. */
function explainedit_body_class( $classes ) {
	$manifest = explainedit_manifest();
	if ( ! empty( $manifest['bodyClass'] ) ) {
		$classes = array_merge( $classes, explode( ' ', $manifest['bodyClass'] ) );
	}
	return $classes;
}
add_filter( 'body_class', 'explainedit_body_class' );

/**
 * The generated page title and meta description, restored.
 *
 * pre_get_document_title at an early priority means an SEO plugin installed
 * later still wins - Yoast and Rank Math filter the same hook afterwards - so
 * this is a default, not a lock. The description is only printed when no known
 * SEO plugin is active, to avoid emitting the tag twice.
 */
function explainedit_document_title( $title ) {
	$manifest = explainedit_manifest();
	if ( is_front_page() && ! empty( $manifest['seo']['title'] ) ) {
		return $manifest['seo']['title'];
	}
	return $title;
}
add_filter( 'pre_get_document_title', 'explainedit_document_title', 5 );

function explainedit_meta_description() {
	$manifest = explainedit_manifest();
	if ( ! is_front_page() || empty( $manifest['seo']['description'] ) ) {
		return;
	}
	if ( defined( 'WPSEO_VERSION' ) || defined( 'RANK_MATH_VERSION' ) || defined( 'SEOPRESS_VERSION' ) || defined( 'AIOSEO_VERSION' ) ) {
		return;
	}
	echo '<meta name="description" content="' . esc_attr( $manifest['seo']['description'] ) . '">' . "
";
}
add_action( 'wp_head', 'explainedit_meta_description', 1 );

function explainedit_register_block() {
	wp_register_script(
		'explainedit-editor',
		get_theme_file_uri( 'assets/editor.js' ),
		array( 'wp-blocks', 'wp-element', 'wp-block-editor', 'wp-components', 'wp-server-side-render', 'wp-i18n' ),
		'1.0.0',
		true
	);
	wp_add_inline_script(
		'explainedit-editor',
		'window.explaineditSections = ' . wp_json_encode( explainedit_manifest() ) . ';',
		'before'
	);

	register_block_type(
		'explainedit/section',
		array(
			'api_version'     => 3,
			'editor_script'   => 'explainedit-editor',
			'attributes'      => array(
				'sectionId' => array(
					'type'    => 'string',
					'default' => '',
				),
				'values'    => array(
					'type'    => 'object',
					'default' => array(),
				),
			),
			'render_callback' => 'explainedit_render_section',
		)
	);
}
add_action( 'init', 'explainedit_register_block' );
