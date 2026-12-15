import type { SmtProductionPackResult } from "@pcb-eco/eda-bridge";

export function buildSmtArtifactPayload(pack: SmtProductionPackResult) {
  return {
    packId: pack.packId,
    projectName: pack.projectName,
    sourcePath: pack.sourcePath,
    outputDir: pack.outputDir,
    exportedAt: pack.exportedAt,
    orderUrls: pack.orderUrls,
    guide: pack.guide,
    bomPreviewRows: pack.bomPreviewRows,
    cplPreviewRows: pack.cplPreviewRows,
    files: pack.files.map((f) => ({
      filename: f.filename,
      role: f.role,
      byteLength: f.byteLength,
      sha256: f.sha256,
      mimeType: f.mimeType,
      downloadUrl: `/api/v1/smt-packs/${encodeURIComponent(pack.packId)}/files/${encodeURIComponent(f.filename)}`,
    })),
  };
}
