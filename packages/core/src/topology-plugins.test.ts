import { describe, expect, it } from "vitest";
import { detectCircuitTopologies, planTopologyReplacement } from "./topology-plugins.js";

describe("pluggable topology replacement plugins", () => {
  it("detects Buck, LDO, RS485 transceiver, and MOSFET topologies", () => {
    const matches = detectCircuitTopologies([
      {
        designator: "U1",
        partName: "TPS54331DR",
        pins: [
          { pinNumber: "2", pinName: "VIN", net: "+24V" },
          { pinNumber: "8", pinName: "PH", net: "SW" },
          { pinNumber: "5", pinName: "VSENSE", net: "FB" },
          { pinNumber: "6", pinName: "GND", net: "GND" },
        ],
      },
      {
        designator: "U2",
        partName: "AMS1117-3.3",
        pins: [
          { pinNumber: "3", pinName: "VIN", net: "+5V" },
          { pinNumber: "2", pinName: "VOUT", net: "+3V3" },
          { pinNumber: "1", pinName: "GND", net: "GND" },
        ],
      },
      {
        designator: "U3",
        partName: "MAX485",
        pins: [
          { pinNumber: "1", pinName: "RO", net: "UART_RX" },
          { pinNumber: "4", pinName: "DI", net: "UART_TX" },
          { pinNumber: "6", pinName: "A", net: "RS485_A" },
          { pinNumber: "7", pinName: "B", net: "RS485_B" },
          { pinNumber: "8", pinName: "VCC", net: "+5V" },
          { pinNumber: "5", pinName: "GND", net: "GND" },
        ],
      },
      {
        designator: "Q1",
        partName: "AO3400A",
        pins: [
          { pinNumber: "1", pinName: "G", net: "PWM_DRV" },
          { pinNumber: "2", pinName: "S", net: "GND" },
          { pinNumber: "3", pinName: "D", net: "LOAD_N" },
        ],
      },
    ]);

    expect(matches.map((m) => m.pluginId)).toEqual([
      "buck-regulator",
      "ldo-regulator",
      "interface-transceiver",
      "power-mosfet",
    ]);
  });

  it("blocks overheated or low-dropout LDO replacements and approves safe SOT-223", () => {
    const src = {
      designator: "U2",
      partName: "AMS1117-3.3",
      footprint: "SOT-223",
      pins: [
        { pinNumber: "3", pinName: "VIN", net: "+5V" },
        { pinNumber: "2", pinName: "VOUT", net: "+3V3" },
        { pinNumber: "1", pinName: "GND", net: "GND" },
      ],
    };

    const unsafeThermal = planTopologyReplacement({
      sourceComponent: src,
      candidate: {
        lcscId: "C99999",
        partName: "TINY_LDO_3V3",
        footprint: "SOT-23",
        vinMaxV: 18,
        ioutMaxA: 0.5,
        fixedVoutV: 3.3,
        dropoutV: 0.3,
        pins: src.pins,
      },
      circuitMaxVinV: 12,
      circuitTargetVoutV: 3.3,
      circuitMaxIoutA: 0.2, // (12 - 3.3) * 0.2 = 1.74W >> SOT-23 0.3W
    });
    expect(unsafeThermal.approved).toBe(false);
    expect(unsafeThermal.safetyViolations[0]).toContain("过热阻断");

    const safeLdo = planTopologyReplacement({
      sourceComponent: src,
      candidate: {
        lcscId: "C6186",
        partName: "AMS1117-3.3_C6186",
        footprint: "SOT-223",
        vinMaxV: 15,
        ioutMaxA: 1.0,
        fixedVoutV: 3.3,
        dropoutV: 1.1,
        tempMinC: -40,
        tempMaxC: 125,
        pins: src.pins,
      },
      circuitMaxVinV: 5,
      circuitTargetVoutV: 3.3,
      circuitMaxIoutA: 0.2,
    });
    expect(safeLdo.approved).toBe(true);
    expect(safeLdo.newPinNetMap["2"]).toBe("+3V3");
  });

  it("blocks RS485 3.3V/5V supply mismatch and MOSFET channel/Vds mismatch", () => {
    const rs485Src = {
      designator: "U3",
      partName: "MAX485",
      pins: [
        { pinNumber: "1", pinName: "RO", net: "UART_RX" },
        { pinNumber: "4", pinName: "DI", net: "UART_TX" },
        { pinNumber: "6", pinName: "A", net: "RS485_A" },
        { pinNumber: "7", pinName: "B", net: "RS485_B" },
        { pinNumber: "8", pinName: "VCC", net: "+5V" },
        { pinNumber: "5", pinName: "GND", net: "GND" },
      ],
    };
    const badRs485 = planTopologyReplacement({
      sourceComponent: rs485Src,
      candidate: {
        lcscId: "C1234",
        partName: "SP3485",
        vinMaxV: 3.6,
        vccNomV: 3.3,
        pins: rs485Src.pins,
      },
      circuitMaxVinV: 5,
      circuitMaxIoutA: 0.1,
      sourceVccNomV: 5,
    });
    expect(badRs485.approved).toBe(false);
    expect(badRs485.safetyViolations[0]).toContain("电平域冲突");

    const mosSrc = {
      designator: "Q1",
      partName: "AO3400A",
      footprint: "SOT-23",
      pins: [
        { pinNumber: "1", pinName: "G", net: "PWM_DRV" },
        { pinNumber: "2", pinName: "S", net: "GND" },
        { pinNumber: "3", pinName: "D", net: "LOAD_N" },
      ],
    };
    const badMos = planTopologyReplacement({
      sourceComponent: mosSrc,
      candidate: {
        lcscId: "C20917",
        partName: "AO3401A",
        footprint: "SOT-23",
        mosfetChannel: "P",
        vinMaxV: 30,
        ioutMaxA: 4,
        pins: mosSrc.pins,
      },
      sourceChannel: "N",
      circuitMaxVinV: 24,
      circuitMaxIoutA: 1,
    });
    expect(badMos.approved).toBe(false);
    expect(badMos.safetyViolations.length).toBeGreaterThanOrEqual(2);
  });
});
