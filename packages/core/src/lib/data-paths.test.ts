import { test, expect } from "bun:test"
import os from "os"
import path from "path"
import { clearEnvCache } from "./env.js"
import { DataPathsManager } from "./data-paths.js"

test("DataPathsManager validates appName", () => {
  const manager = new DataPathsManager()

  // Valid names should work
  expect(() => {
    manager.appName = "myapp"
  }).not.toThrow()

  expect(() => {
    manager.appName = "my-app"
  }).not.toThrow()

  expect(() => {
    manager.appName = "my_app"
  }).not.toThrow()

  expect(() => {
    manager.appName = "MyApp123"
  }).not.toThrow()

  // Invalid names should throw
  expect(() => {
    manager.appName = ""
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = "   "
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = "app/name"
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = "app\\name"
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = "app<name"
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = "app>name"
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = 'app"name'
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = "app|name"
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = "app?name"
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = "app*name"
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = "CON"
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = "PRN"
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = "app."
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = "app "
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = "."
  }).toThrow("Invalid app name")

  expect(() => {
    manager.appName = ".."
  }).toThrow("Invalid app name")
})

test("DataPathsManager constructor uses valid default appName", () => {
  // Should not throw when creating a new instance
  expect(() => {
    new DataPathsManager()
  }).not.toThrow()

  const manager = new DataPathsManager()
  expect(manager.appName).toBe("opentui")
})

test("DataPathsManager emits paths:changed event when appName changes", async () => {
  const manager = new DataPathsManager()
  let eventFired = false
  let eventPaths: any = null

  manager.on("paths:changed", (paths) => {
    eventFired = true
    eventPaths = paths
  })

  const originalAppName = manager.appName
  manager.appName = "test-app-event"

  expect(eventFired).toBe(true)
  expect(eventPaths).toBeDefined()
  expect(eventPaths.globalDataPath).toContain("test-app-event")
  expect(eventPaths.globalConfigPath).toContain("test-app-event")
  expect(eventPaths.globalConfigFile).toContain("test-app-event")
  expect(eventPaths.localConfigFile).toContain("test-app-event")
})

test("DataPathsManager does not emit event when appName is set to same value", () => {
  const manager = new DataPathsManager()
  let eventFired = false

  manager.on("paths:changed", () => {
    eventFired = true
  })

  // Set to the same value
  manager.appName = manager.appName

  expect(eventFired).toBe(false)
})

if (process.platform === "linux") {
  test("DataPathsManager ignores relative XDG homes independently", () => {
    const original = {
      XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
      XDG_DATA_HOME: process.env.XDG_DATA_HOME,
    }
    try {
      process.env.XDG_CONFIG_HOME = "relative/config"
      process.env.XDG_DATA_HOME = "/custom/data"
      clearEnvCache()
      const configFallback = new DataPathsManager()
      expect(configFallback.globalConfigPath).toBe(path.join(os.homedir(), ".config", "opentui"))
      expect(configFallback.globalDataPath).toBe("/custom/data/opentui")

      process.env.XDG_CONFIG_HOME = "/custom/config"
      process.env.XDG_DATA_HOME = "../data"
      clearEnvCache()
      const dataFallback = new DataPathsManager()
      expect(dataFallback.globalConfigPath).toBe("/custom/config/opentui")
      expect(dataFallback.globalDataPath).toBe(path.join(os.homedir(), ".local/share", "opentui"))
    } finally {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      clearEnvCache()
    }
  })
}
