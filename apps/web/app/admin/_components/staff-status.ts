export type StaffStatus = {
  required: boolean;
  enrolled: boolean;
  verified: boolean;
  recent: boolean;
};

export const staffStatusPath = "/api/auth/staff/status";
export const stepUpRequired = "endercharts:step-up-required";
