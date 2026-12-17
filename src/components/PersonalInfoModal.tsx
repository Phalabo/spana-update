import React, { useState } from 'react';
import { X, IdCard, Heart, Car, MapPin, Mail, Phone, Save } from 'lucide-react';
import { ResumeData } from '../types/resume';
import { splitEditableNames, combineEditableNames } from '../utils/avatarUtils';
import {
  MARITAL_STATUS_OPTIONS,
  DRIVING_LICENSE_OPTIONS,
  combinePhysicalAddressLine,
  extractAgeFromSaId,
  formatShortDrivingLicense,
} from '../utils/cvMatchParameters';

interface PersonalInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
  personalInfo: ResumeData['personalInfo'];
  onSave: (updated: ResumeData['personalInfo']) => void;
}

export const PersonalInfoModal: React.FC<PersonalInfoModalProps> = ({
  isOpen,
  onClose,
  personalInfo,
  onSave,
}) => {
  const initialNames = splitEditableNames(personalInfo?.fullName);

  const [formData, setFormData] = useState({
    firstName: initialNames.firstName,
    middleNames: personalInfo?.middleNames || '',
    maidenName: personalInfo?.maidenName || '',
    surname: initialNames.surname,
    title: personalInfo?.title || '',
    email: personalInfo?.email || '',
    phone: personalInfo?.phone || '',
    streetAddress: personalInfo?.streetAddress || '',
    suburb: personalInfo?.suburb || '',
    city: personalInfo?.city || '',
    areaCode: personalInfo?.areaCode || '',
    location: personalInfo?.location || '',
    idNumber: personalInfo?.idNumber || '',
    maritalStatus: personalInfo?.maritalStatus || '',
    drivingLicense: personalInfo?.drivingLicense ? formatShortDrivingLicense(personalInfo.drivingLicense) : '',
    whatsapp: personalInfo?.whatsapp || '',
    github: personalInfo?.github || '',
    website: personalInfo?.website || '',
  });

  React.useEffect(() => {
    if (isOpen && personalInfo) {
      const names = splitEditableNames(personalInfo.fullName);
      setFormData({
        firstName: names.firstName,
        middleNames: personalInfo.middleNames || '',
        maidenName: personalInfo.maidenName || '',
        surname: names.surname,
        title: personalInfo.title || '',
        email: personalInfo.email || '',
        phone: personalInfo.phone || '',
        streetAddress: personalInfo.streetAddress || '',
        suburb: personalInfo.suburb || '',
        city: personalInfo.city || '',
        areaCode: personalInfo.areaCode || '',
        location: personalInfo.location || '',
        idNumber: personalInfo.idNumber || '',
        maritalStatus: personalInfo.maritalStatus || '',
        drivingLicense: personalInfo.drivingLicense ? formatShortDrivingLicense(personalInfo.drivingLicense) : '',
        whatsapp: personalInfo.whatsapp || '',
        github: personalInfo.github || '',
        website: personalInfo.website || '',
      });
    }
  }, [isOpen, personalInfo]);

  if (!isOpen) return null;

  const derivedAge = extractAgeFromSaId(formData.idNumber);

  const handleChange = (field: keyof typeof formData, value: string) => {
    setFormData((prev) => {
      const next = { ...prev, [field]: value };
      if (field === 'streetAddress' || field === 'suburb' || field === 'city' || field === 'areaCode') {
        const combined = combinePhysicalAddressLine({
          streetAddress: next.streetAddress,
          suburb: next.suburb,
          city: next.city,
          areaCode: next.areaCode,
        });
        next.location = combined || prev.location;
      }
      return next;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const { firstName, surname, ...rest } = formData;
    const combinedAddr = combinePhysicalAddressLine({
      streetAddress: rest.streetAddress,
      suburb: rest.suburb,
      city: rest.city,
      areaCode: rest.areaCode,
    });
    onSave({
      ...personalInfo,
      ...rest,
      location: combinedAddr || rest.location,
      fullName: combineEditableNames(firstName, surname),
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
      <div 
        role="dialog"
        aria-modal="true"
        aria-labelledby="personal-info-modal-title"
        className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/70 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-600 dark:text-blue-400">
              <IdCard className="w-4 h-4" />
            </div>
            <div>
              <h2 id="personal-info-modal-title" className="text-sm font-bold text-slate-900 dark:text-white">
                Personal Information &amp; ID Details
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Update your name, ID number, marital status, driver&apos;s license, and contact details
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-4 text-xs">
          {/* Personal Details Box */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 space-y-3">
            <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider block">
              Personal Details (Name, ID &amp; Marital Status)
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="modal-id-number" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between gap-1">
                  <span className="flex items-center gap-1">
                    <IdCard className="w-3 h-3 text-slate-400" />
                    <span>ID / National ID</span>
                  </span>
                  {derivedAge.age !== null && (
                    <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                      Age: {derivedAge.age}
                    </span>
                  )}
                </label>
                <input
                  id="modal-id-number"
                  name="national-id"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="e.g. 940212 5098 087"
                  value={formData.idNumber}
                  onChange={(e) => handleChange('idNumber', e.target.value)}
                  className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
                />
              </div>

              <div>
                <label htmlFor="modal-marital-status" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1">
                  <Heart className="w-3 h-3 text-slate-400" />
                  <span>Marital Status</span>
                </label>
                <select
                  id="modal-marital-status"
                  name="marital-status"
                  value={formData.maritalStatus}
                  onChange={(e) => handleChange('maritalStatus', e.target.value)}
                  className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
                >
                  <option value="">Select marital status...</option>
                  {MARITAL_STATUS_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                  {formData.maritalStatus &&
                    !MARITAL_STATUS_OPTIONS.some((o) => o.toLowerCase() === formData.maritalStatus.toLowerCase()) && (
                      <option value={formData.maritalStatus}>{formData.maritalStatus}</option>
                    )}
                </select>
              </div>

              <div>
                <label htmlFor="modal-driving-license" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1">
                  <Car className="w-3.5 h-3.5 text-slate-400" />
                  <span>Driving License</span>
                </label>
                <select
                  id="modal-driving-license"
                  name="driving-license"
                  value={formData.drivingLicense}
                  onChange={(e) => handleChange('drivingLicense', e.target.value)}
                  className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
                >
                  <option value="">Select driving license...</option>
                  {DRIVING_LICENSE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                  {formData.drivingLicense &&
                    !DRIVING_LICENSE_OPTIONS.some((o) => o.toLowerCase() === formData.drivingLicense.toLowerCase()) && (
                      <option value={formData.drivingLicense}>{formData.drivingLicense}</option>
                    )}
                </select>
              </div>
            </div>
          </div>

          {/* First Name, Middle Names, Maiden Name & Surname */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="order-1 sm:order-1">
              <label htmlFor="modal-first-name" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                First Name
              </label>
              <input
                id="modal-first-name"
                name="given-name"
                type="text"
                autoComplete="given-name"
                placeholder="e.g. Sipho"
                value={formData.firstName}
                onChange={(e) => handleChange('firstName', e.target.value)}
                className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
              />
            </div>
            <div className="order-4 sm:order-2">
              <label htmlFor="modal-surname" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Surname
              </label>
              <input
                id="modal-surname"
                name="family-name"
                type="text"
                autoComplete="family-name"
                placeholder="e.g. Dlamini"
                value={formData.surname}
                onChange={(e) => handleChange('surname', e.target.value)}
                className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
              />
            </div>
            <div className="order-2 sm:order-3">
              <label htmlFor="modal-middle-names" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Middle Names <span className="text-[10px] font-normal text-slate-400">(Optional)</span>
              </label>
              <input
                id="modal-middle-names"
                name="additional-name"
                type="text"
                autoComplete="additional-name"
                placeholder="e.g. Thabo"
                value={formData.middleNames}
                onChange={(e) => handleChange('middleNames', e.target.value)}
                className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
              />
            </div>
            <div className="order-3 sm:order-4">
              <label htmlFor="modal-maiden-name" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Maiden Name <span className="text-[10px] font-normal text-slate-400">(Optional)</span>
              </label>
              <input
                id="modal-maiden-name"
                name="maiden-name"
                type="text"
                autoComplete="off"
                placeholder="e.g. Ndlovu"
                value={formData.maidenName}
                onChange={(e) => handleChange('maidenName', e.target.value)}
                className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
              />
            </div>
          </div>

          <div>
            <label htmlFor="modal-professional-title" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Professional Title <span className="text-[10px] font-normal text-slate-400">(Optional)</span>
            </label>
            <input
              id="modal-professional-title"
              name="organization-title"
              type="text"
              autoComplete="organization-title"
              placeholder="e.g. Operations Manager, Senior Financial Accountant"
              value={formData.title}
              onChange={(e) => handleChange('title', e.target.value)}
              className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
            />
          </div>

          {/* Contact Details */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-700/80 space-y-3">
            <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider block">
              Contact Details
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="modal-email" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1">
                <Mail className="w-3 h-3 text-slate-400" />
                <span>Email Address</span>
              </label>
              <input
                id="modal-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder="sipho.dlamini@gmail.com"
                value={formData.email}
                onChange={(e) => handleChange('email', e.target.value)}
                className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
              />
            </div>
            <div>
              <label htmlFor="modal-phone" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1">
                <Phone className="w-3 h-3 text-slate-400" />
                <span>Phone Number</span>
              </label>
              <input
                id="modal-phone"
                name="tel"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="072 123 4567"
                value={formData.phone}
                onChange={(e) => handleChange('phone', e.target.value)}
                className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
              />
              </div>
            </div>
          </div>

          {/* Physical Address (4 fields, rendered on resume as single line) */}
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1">
                <MapPin className="w-3 h-3 text-slate-400" />
                <span>Physical Address</span>
              </span>
              {formData.location && (
                <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-[230px]">
                  CV line: {formData.location}
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="modal-street-address" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Street Address / House Number
                </label>
                <input
                  id="modal-street-address"
                  name="address-line1"
                  type="text"
                  autoComplete="address-line1"
                  placeholder="e.g. 42 Rivonia Road"
                  value={formData.streetAddress}
                  onChange={(e) => handleChange('streetAddress', e.target.value)}
                  className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
                />
              </div>
              <div>
                <label htmlFor="modal-suburb" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Suburb
                </label>
                <input
                  id="modal-suburb"
                  name="address-level3"
                  type="text"
                  autoComplete="off"
                  placeholder="e.g. Sandton"
                  value={formData.suburb}
                  onChange={(e) => handleChange('suburb', e.target.value)}
                  className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
                />
              </div>
              <div>
                <label htmlFor="modal-city" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  City
                </label>
                <input
                  id="modal-city"
                  name="address-level2"
                  type="text"
                  autoComplete="address-level2"
                  placeholder="e.g. Johannesburg"
                  value={formData.city}
                  onChange={(e) => handleChange('city', e.target.value)}
                  className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
                />
              </div>
              <div>
                <label htmlFor="modal-area-code" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Area Code
                </label>
                <input
                  id="modal-area-code"
                  name="postal-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  placeholder="e.g. 2196"
                  value={formData.areaCode}
                  onChange={(e) => handleChange('areaCode', e.target.value)}
                  className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
                />
              </div>
            </div>
          </div>

          {/* WhatsApp & Website (Optional) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="modal-whatsapp" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between gap-1">
                <span className="flex items-center gap-1">
                  <Phone className="w-3 h-3 text-emerald-500" />
                  <span>WhatsApp Number</span>
                </span>
                <span className="text-[10px] font-medium text-slate-400">Optional</span>
              </label>
              <input
                id="modal-whatsapp"
                name="whatsapp"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="072 123 4567"
                value={formData.whatsapp || ''}
                onChange={(e) => {
                  handleChange('whatsapp', e.target.value);
                  handleChange('github', e.target.value);
                }}
                className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
              />
            </div>
            <div>
              <label htmlFor="modal-website" className="block font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between gap-1">
                <span>Portfolio / Website</span>
                <span className="text-[10px] font-medium text-slate-400">Optional</span>
              </label>
              <input
                id="modal-website"
                name="website"
                type="url"
                inputMode="url"
                placeholder="https://myportfolio.co.za"
                value={formData.website || ''}
                onChange={(e) => handleChange('website', e.target.value)}
                className="w-full px-2.5 py-[5px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-slate-900 dark:focus:ring-white"
              />
            </div>
          </div>

          {/* Actions */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-bold flex items-center gap-1 hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors shadow-xs cursor-pointer"
            >
              <Save className="w-3 h-3" />
              <span>Save &amp; Update CV</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
