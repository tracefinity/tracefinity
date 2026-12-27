# Exporting

## Bin export

From the bin editor, click **Export** to open the download menu. Available formats depend on what the bin contains.

### STL

Standard mesh format. Works with every slicer (PrusaSlicer, Cura, OrcaSlicer, etc.).

If the bin is too large for the configured bed size or the bin is separated by the partial bins configuration, it is split. The export menu then shows **Full STL** (the merged file) and a ZIP with one STL per part, labelled with the part count, such as **ZIP (2 parts)**. The split count is also shown in the sidebar banner. A partial bins layout that leaves a single piece still exports it in a ZIP, shown as **ZIP (bin)**.

With **Contrast Insert** on, the ZIP also holds the insert STL. A split bin then shows **ZIP (2 parts + insert)**. A bin that is not split shows **STL** and **ZIP (bin + insert)**, which holds the bin STL and the insert STL.

### 3MF

Compressed format with multi-body support. Only generated when the bin has text labels, because the label geometry is stored as a separate body for multi-colour printing. The bin body and text body are exported as distinct objects in the 3MF file.

Internally uses trimesh for the 3MF scene assembly. The bin and text meshes are exported as named geometries.

### STEP

If STEP writing fails, the preview and STL remain available. Reopen the bin
to retry generation. A stale preview requires a refresh before downloading.

Choose **STEP** to open the full bin as editable solids in a CAD app. The
file uses the same geometry as the generated preview and STL, including
tool pockets, walls, stacking lip, base, and labels.

### Insert STL

Available when **Contrast Insert** is enabled in the bin configuration. This is a separate STL of just the insert piece, intended for printing in a contrasting colour. Download it from the export menu alongside the main bin STL.

Choose **Insert STEP** for an editable CAD version of that separate piece.

## Tool export

From the tool editor, download the outline as an SVG file. Useful for laser cutting, CNC routing, or importing into CAD software.

## Print recommendations

Tracefinity bins are standard Gridfinity geometry, so the usual print settings apply:

| Setting | Recommendation |
|-|-|
| Layer height | 0.2mm default. 0.16mm for a smoother stacking lip. |
| Infill | 10-15%. Bin walls are thin and do not need much internal structure. |
| Supports | Not needed. Bins are designed to print without supports. |
| Material | PLA works well. PETG for more durability. |
| Orientation | Print with the base down (the default orientation in the exported file). |
