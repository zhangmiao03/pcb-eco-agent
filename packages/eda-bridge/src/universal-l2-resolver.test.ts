import { describe, expect, it } from "vitest";
import { traceBuckTopologyFromNetlist } from "./universal-l2-resolver.js";

describe("universal-l2-resolver (Zero-Spec Netlist Topology Discovery)", () => {
  it("auto-discovers Buck IC, pinInfoMap nets, FB resistors, 24V Vin, 5.0V Vout, and locked peripherals without eco-spec.json", () => {
    const netlist = {
      format: "JLCEDA",
      version: "2.0.0",
      components: {
        id_u1: {
          props: {
            Designator: "U1",
            "Supplier Part": "C9865",
            "Manufacturer Part": "TPS54331DR",
            "Supplier Footprint": "SOIC-8",
            "Voltage - Supply": "3.5V~28V",
            "Output Current": "3A",
            "Operating Temperature": "-40℃~+125℃",
          },
          pinInfoMap: {
            "1": { name: "BOOT", number: "1", net: "BST_NODE" },
            "2": { name: "VIN", number: "2", net: "+24V_IN" },
            "3": { name: "EN", number: "3", net: "BUCK_EN" },
            "5": { name: "VSENSE", number: "5", net: "BUCK_FB" },
            "7": { name: "GND", number: "7", net: "GND" },
            "8": { name: "PH", number: "8", net: "SW_NODE" },
          },
        },
        id_r1: {
          props: {
            Designator: "R1",
            "Supplier Part": "C23153",
            "Manufacturer Part": "0603WAF3902T5E",
            "Supplier Footprint": "0603",
            Resistance: "39kΩ",
          },
          pinInfoMap: {
            "1": { name: "1", number: "1", net: "+5V_OUT" },
            "2": { name: "2", number: "2", net: "BUCK_FB" },
          },
        },
        id_r2: {
          props: {
            Designator: "R2",
            "Supplier Part": "C23234",
            "Manufacturer Part": "0603WAF7501T5E",
            "Supplier Footprint": "0603",
            Resistance: "7.5kΩ",
          },
          pinInfoMap: {
            "1": { name: "1", number: "1", net: "BUCK_FB" },
            "2": { name: "2", number: "2", net: "GND" },
          },
        },
        id_u2: {
          props: {
            Designator: "U2",
            "Supplier Part": "C6186",
            "Manufacturer Part": "AMS1117-3.3",
          },
          pinInfoMap: {
            "1": { name: "GND", number: "1", net: "GND" },
            "2": { name: "VOUT", number: "2", net: "+3V3_MCU" },
            "3": { name: "VIN", number: "3", net: "+5V_OUT" },
          },
        },
        id_led1: {
          props: { Designator: "LED1", "Supplier Part": "C2286" },
          pinInfoMap: {
            "1": { name: "1", number: "1", net: "GND" },
            "2": { name: "2", number: "2", net: "LED_TX" },
          },
        },
      },
    };

    const traced = traceBuckTopologyFromNetlist(netlist);
    expect(traced.targetDesignator).toBe("U1");
    expect(traced.oldChip.partName).toBe("TPS54331DR");
    expect(traced.oldChip.vrefV).toBe(0.8);
    expect(traced.fbTopDesignator).toBe("R1");
    expect(traced.fbBottomDesignator).toBe("R2");
    expect(traced.fbFootprint).toBe("0603");
    expect(traced.circuitMaxVinV).toBe(24);
    expect(traced.circuitTargetVoutV).toBe(5.0);
    expect(traced.vinNet).toBe("+24V_IN");
    expect(traced.voutNet).toBe("+5V_OUT");
    expect(traced.existingPinNets["8"]).toBe("SW_NODE");
    expect(traced.lockedDesignators).toEqual(["U2", "LED1"]);
  });
});
