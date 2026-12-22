/**
 * @author Theodore Kruczek
 * @description Orbital Object ToolKit (ootk) is a collection of tools for working
 * with satellites and other orbital objects.
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 *
 * Orbital Object ToolKit is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * See the GNU Affero General Public License for more details.
 */

// Re-exported from ./frames (co-located with StateVector to avoid an
// extends-crossing load-order cycle). See ./frames for details.
export { ITRF } from './frames';
export type { EarthOrientation } from './frames';
