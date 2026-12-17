/**
 * Editor UI for the explainedit/section block.
 *
 * No build step on purpose - this ships inside the theme and has to run as-is
 * on any WordPress install, so it uses wp.element.createElement rather than
 * JSX and only the globals WordPress already provides.
 *
 * The canvas preview is a ServerSideRender of the same PHP callback the front
 * end uses, so what the editor shows is what visitors get. Content is edited
 * in the inspector, one control per slot, typed by the slot's kind.
 */
( function ( wp ) {
	if ( ! wp || ! wp.blocks ) {
		return;
	}

	var el = wp.element.createElement;
	var Fragment = wp.element.Fragment;
	var __ = wp.i18n.__;
	var blockEditor = wp.blockEditor;
	var components = wp.components;
	var ServerSideRender = wp.serverSideRender;
	var catalog = window.explaineditSections || { order: [], sections: {} };

	var MEDIA_KINDS = { image: true, logo: true, video: true };

	/**
	 * Slot ids are machine-shaped ("hero.cta.1") and the ingest descriptions are
	 * often just "Author-marked content for hero.cta.1", which tells an editor
	 * nothing. Turn the id itself into a readable label instead.
	 */
	function labelFor( slot ) {
		var description = slot.description || '';
		if ( description && description.indexOf( 'Author-marked content for' ) !== 0 ) {
			return description;
		}
		var words = slot.id.replace( /[._-]+/g, ' ' ).trim();
		return words.charAt( 0 ).toUpperCase() + words.slice( 1 );
	}

	/** Group a section's fields by the first segment of their id, so a 118-field
	 * section arrives as a handful of named panels instead of one endless list. */
	function groupSlots( slots ) {
		var groups = [];
		var byName = {};
		( slots || [] ).forEach( function ( slot ) {
			var parts = slot.id.split( '.' );
			var name = parts.length > 1 ? parts[ 0 ] : 'general';
			if ( ! byName[ name ] ) {
				byName[ name ] = { name: name, slots: [] };
				groups.push( byName[ name ] );
			}
			byName[ name ].slots.push( slot );
		} );
		return groups;
	}

	function valueOf( section, attributes, slotId ) {
		if ( attributes.values && Object.prototype.hasOwnProperty.call( attributes.values, slotId ) ) {
			return attributes.values[ slotId ];
		}
		return ( section.defaults && section.defaults[ slotId ] ) || '';
	}

	function slotControl( props, section, slot ) {
		var current = valueOf( section, props.attributes, slot.id );
		var update = function ( next ) {
			var values = Object.assign( {}, props.attributes.values );
			values[ slot.id ] = next;
			props.setAttributes( { values: values } );
		};

		if ( MEDIA_KINDS[ slot.kind ] ) {
			return el(
				'div',
				{ key: slot.id, style: { marginBottom: '16px' } },
				el( components.TextControl, {
					label: labelFor( slot ),
					value: current,
					onChange: update,
					help: __( 'Image or video URL', 'explainedit' )
				} ),
				el(
					blockEditor.MediaUploadCheck,
					{},
					el( blockEditor.MediaUpload, {
						onSelect: function ( media ) {
							update( media.url );
						},
						allowedTypes: slot.kind === 'video' ? [ 'video' ] : [ 'image' ],
						render: function ( open ) {
							return el(
								components.Button,
								{ variant: 'secondary', onClick: open.open },
								__( 'Choose from Media Library', 'explainedit' )
							);
						}
					} )
				)
			);
		}

		var isLong = slot.kind === 'richtext' || ( current && current.length > 90 );
		return el( isLong ? components.TextareaControl : components.TextControl, {
			key: slot.id,
			label: labelFor( slot ),
			value: current,
			rows: isLong ? 4 : undefined,
			onChange: update
		} );
	}

	wp.blocks.registerBlockType( 'explainedit/section', {
		apiVersion: 3,
		title: __( 'Website section', 'explainedit' ),
		description: __( 'A section of the exported website. Edit its text and images here; its layout lives in the theme.', 'explainedit' ),
		icon: 'align-wide',
		category: 'design',
		attributes: {
			sectionId: { type: 'string', default: '' },
			values: { type: 'object', default: {} }
		},
		supports: { html: false, customClassName: false, reusable: false },
		variations: ( catalog.order || [] ).map( function ( id ) {
			var section = catalog.sections[ id ] || {};
			return {
				name: id,
				title: section.label || id,
				attributes: { sectionId: id },
				scope: [ 'inserter' ],
				isActive: function ( blockAttributes, variationAttributes ) {
					return blockAttributes.sectionId === variationAttributes.sectionId;
				}
			};
		} ),
		edit: function ( props ) {
			var section = catalog.sections[ props.attributes.sectionId ];
			// 'no-motion' activates the templates' own reduced-motion escape hatch
			// ('.no-motion [data-reveal] { opacity: 1 }'), which several of them ship.
			var blockProps = blockEditor.useBlockProps( { className: 'no-motion' } );

			if ( ! section ) {
				return el(
					'div',
					blockProps,
					el(
						components.Placeholder,
						{ label: __( 'Website section', 'explainedit' ) },
						__( 'Pick a section from the block inserter.', 'explainedit' )
					)
				);
			}

			var groups = groupSlots( section.slots );

			return el(
				Fragment,
				{},
				el(
					blockEditor.InspectorControls,
					{},
					groups.map( function ( group, index ) {
						return el(
							components.PanelBody,
							{
								key: group.name,
								title: group.name.charAt( 0 ).toUpperCase() + group.name.slice( 1 ),
								initialOpen: index === 0
							},
							group.slots.map( function ( slot ) {
								return slotControl( props, section, slot );
							} )
						);
					} )
				),
				el(
					'div',
					blockProps,
					el( ServerSideRender, {
						block: 'explainedit/section',
						attributes: props.attributes
					} )
				)
			);
		},
		save: function () {
			return null;
		}
	} );
} )( window.wp );
