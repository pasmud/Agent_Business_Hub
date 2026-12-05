import React, { useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/glass/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/glass/card";
import { Input } from "@/components/glass/input";
import { OfficeDialog } from "@/components/glass/office-dialog";
import { api } from "@/lib/office";

function Select({ children, ...props }) {
  return <div className="native-select">
    <select className="glass-focus bg-fill rounded-control" {...props}>{children}</select>
    <ChevronDown aria-hidden />
  </div>;
}

export function ManageOffice({ office, rooms, token, saving, onUnlock, onChange, onClose }) {
  const [notice, setNotice] = useState(null);
  const [checking, setChecking] = useState(false);
  const [choice, setChoice] = useState("");
  const room = rooms.find(({ id }) => id === choice) ?? rooms[0];
  const floors = office?.layout.floors ?? [];

  async function unlock(event) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("adminCode")).trim();
    setChecking(true);
    setNotice(null);
    try {
      await api("/api/admin", { method: "POST", token: code });
      onUnlock(code);
    } catch (error) {
      setNotice({ error: true, message: error.message });
    } finally {
      setChecking(false);
    }
  }

  async function apply(action, message) {
    setNotice(null);
    try {
      if (await onChange(action)) setNotice({ error: false, message });
    } catch (error) {
      setNotice({ error: true, message: error.message });
    }
  }

  function submit(event, action, fields, message) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const input = Object.fromEntries(fields.map((name) => [name, values.get(name)]));
    void apply({ ...action, ...input }, message);
  }

  return <OfficeDialog title="Manage office" onClose={onClose} className="manage-dialog">
    <div className="manage-scroll panel-scroll">
      {notice && <p className={notice.error ? "inline-error" : "inline-success"} role="status">{notice.message}</p>}
      {!token ? (
        <form className="unlock-form" onSubmit={unlock}>
          <label htmlFor="admin-code">Admin code</label>
          <Input id="admin-code" name="adminCode" type="password" autoComplete="off" required />
          <Button type="submit" loading={checking}>Unlock</Button>
        </form>
      ) : <>
        <Card material="solid" elevation="flat" size="sm">
          <CardHeader><CardTitle>Floors</CardTitle></CardHeader>
          <CardContent className="settings-content">
            <form className="settings-form" onSubmit={(event) => submit(event, { type: "add-floor" }, ["name"], "Floor added.")}>
              <label htmlFor="new-floor">New floor</label>
              <div className="settings-row">
                <Input id="new-floor" name="name" placeholder="Floor name" maxLength={60} required />
                <Button type="submit" disabled={saving} variant="secondary"><Plus /> Add floor</Button>
              </div>
            </form>
            {floors.map((floor, index) => {
              const occupied = Object.values(office.layout.rooms).some(({ floorId }) => floorId === floor.id);
              return <div className="floor-setting" key={floor.id}>
                <form className="settings-row" key={floor.name}
                  onSubmit={(event) => submit(event, { type: "rename-floor", floorId: floor.id }, ["name"], "Floor renamed.")}>
                  <Input name="name" aria-label={"Name for " + floor.name} defaultValue={floor.name} maxLength={60} required />
                  <Button type="submit" disabled={saving} variant="ghost" size="sm">Rename</Button>
                </form>
                <div className="floor-order">
                  <Button variant="ghost" size="icon-sm" type="button" aria-label={"Move " + floor.name + " up"} disabled={saving || index === 0}
                    onClick={() => apply({ type: "reorder-floor", floorId: floor.id, direction: "up" }, "Floor order updated.")}><ArrowUp /></Button>
                  <Button variant="ghost" size="icon-sm" type="button" aria-label={"Move " + floor.name + " down"} disabled={saving || index === floors.length - 1}
                    onClick={() => apply({ type: "reorder-floor", floorId: floor.id, direction: "down" }, "Floor order updated.")}><ArrowDown /></Button>
                  {floor.id !== "main" && <Button variant="ghost" size="icon-sm" type="button" aria-label={"Remove " + floor.name} disabled={saving || occupied}
                    onClick={() => apply({ type: "remove-floor", floorId: floor.id }, "Floor removed.")}><Trash2 /></Button>}
                </div>
              </div>;
            })}
          </CardContent>
        </Card>
        <Card material="solid" elevation="flat" size="sm">
          <CardHeader><CardTitle>Project rooms</CardTitle></CardHeader>
          <CardContent className="settings-content">
            {room ? <>
              <div className="settings-form">
                <label htmlFor="room-choice">Project room</label>
                <Select id="room-choice" value={room.id} onChange={(event) => setChoice(event.target.value)}>
                  {rooms.map(({ id, roomName }) => <option key={id} value={id}>{roomName}</option>)}
                </Select>
              </div>
              <form className="settings-form" key={room.id + room.floorId}
                onSubmit={(event) => submit(event, { type: "move-room", projectId: room.id }, ["floorId"], "Room moved.")}>
                <label htmlFor="destination-floor">Destination floor</label>
                <div className="settings-row">
                  <Select id="destination-floor" name="floorId" defaultValue={room.floorId}>
                    {floors.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                  </Select>
                  <Button type="submit" disabled={saving} variant="secondary">Move room</Button>
                </div>
              </form>
              <form className="settings-form" key={room.id + room.roomName}
                onSubmit={(event) => submit(event, { type: "rename-room", projectId: room.id }, ["name"], "Room renamed.")}>
                <label htmlFor="room-name">Room name</label>
                <div className="settings-row">
                  <Input id="room-name" name="name" maxLength={60} defaultValue={room.roomName} required />
                  <Button type="submit" disabled={saving} variant="ghost">Rename room</Button>
                </div>
              </form>
            </> : <p className="secondary-text">Project rooms appear once Codex chats are discovered.</p>}
          </CardContent>
        </Card>
      </>}
    </div>
  </OfficeDialog>;
}
