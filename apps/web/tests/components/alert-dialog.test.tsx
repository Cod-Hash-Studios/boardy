import { expect, it } from "bun:test";
import { AlertDialog, AlertDialogContent, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { renderWithProviders } from "../helpers/render";

it("a question asked from a dialog dims that dialog", () => {
  renderWithProviders(
    <Dialog open>
      <DialogContent>
        <DialogTitle>Partager</DialogTitle>
        <AlertDialog open>
          <AlertDialogContent>
            <AlertDialogTitle>Couper le lien ?</AlertDialogTitle>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>,
  );
  expect(document.querySelector("[data-slot=dialog-overlay]")).not.toBeNull();
  expect(document.querySelector("[data-slot=alert-dialog-overlay]")).not.toBeNull();
});
